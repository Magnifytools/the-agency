"""Hoja de ruta del proyecto: iniciativas e hitos (``project_phases``).

- ``spread_days``: reparte N tareas por los días laborables de una iniciativa,
  de forma uniforme (la primera, el primer día; nunca en el pasado).
- ``distribute_phase_tasks``: planifica (``scheduled_date``) las tareas abiertas
  de una iniciativa con ``update_task`` (mismas validaciones y paso a En curso
  que el ``PUT``; cada cambio entra en el Deshacer de la petición).
- ``phase_response``: la respuesta de una fase, igual en todas las rutas.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import noload

from backend.db.models import PhaseType, Project, ProjectPhase, Task, TaskStatus, User
from backend.schemas.project import ProjectPhaseResponse
from backend.services.domain_writes import update_task as update_task_write
from backend.services.holidays import holidays_for
from backend.services.temporal import business_today


def as_day(value: date | datetime) -> date:
    """Día civil de una fecha de fase (columna DateTime; a veces llega un date)."""
    return value.date() if isinstance(value, datetime) else value


def working_days(start: date, end: date, holidays: frozenset[date] | set[date] = frozenset()) -> list[date]:
    """Lunes a viernes entre ``start`` y ``end`` (ambos incluidos), sin festivos."""
    days: list[date] = []
    day = start
    while day <= end:
        if day.weekday() < 5 and day not in holidays:
            days.append(day)
        day += timedelta(days=1)
    return days


def spread_days(days: list[date], count: int) -> list[date]:
    """``count`` días repartidos de forma uniforme por ``days`` (en orden).

    Con más tareas que días, varias caen el mismo día. La primera siempre va
    el primer día y, con dos o más, la última nunca después del último.
    """
    if count <= 0 or not days:
        return []
    return [days[(i * len(days)) // count] for i in range(count)]


async def roadmap_owner(db: AsyncSession, owner_id: int | None, project_id: int | None) -> User | None:
    """Quien recibe las tareas (y cuyos festivos cuentan): el responsable de la
    iniciativa o, sin él, el del proyecto. Sin ninguno: sólo festivos nacionales."""
    if owner_id is None and project_id is not None:
        owner_id = await db.scalar(select(Project.owner_id).where(Project.id == project_id))
    return await db.get(User, owner_id) if owner_id else None


async def plannable_days_between(
    db: AsyncSession, start: date | None, end: date | None, owner: User | None,
) -> list[date]:
    """Días laborables de ``start`` a ``end`` desde hoy (los pasados no se planifican)."""
    if end is None:
        raise HTTPException(422, "Pon fecha de fin a la iniciativa para repartir sus tareas")
    today = business_today()
    start = max(start or end, today)
    if end < start:
        raise HTTPException(422, "La iniciativa ya ha terminado: cambia sus fechas para repartir las tareas")
    holidays = set(await holidays_for(db, owner, start, end))
    days = working_days(start, end, holidays)
    if not days:
        raise HTTPException(422, "La iniciativa no tiene días laborables por delante")
    return days


async def plannable_days(db: AsyncSession, phase: ProjectPhase, owner: User | None) -> list[date]:
    """Días laborables de la iniciativa desde hoy."""
    if phase.due_date is None:
        raise HTTPException(422, "Pon fecha de fin a la iniciativa para repartir sus tareas")
    return await plannable_days_between(
        db, as_day(phase.start_date or phase.due_date), as_day(phase.due_date), owner,
    )


def _open_phase_tasks(phase_id: int):
    return (
        select(Task)
        .where(
            Task.phase_id == phase_id,
            Task.retired_at.is_(None),
            Task.is_recurring.is_(False),
            Task.status.notin_([TaskStatus.completed, TaskStatus.waiting]),
        )
        .options(noload("*"))
        .order_by(Task.sort_rank.collate("C").asc().nullslast(), Task.id.asc())
    )


async def distribute_phase_tasks(
    db: AsyncSession, phase: ProjectPhase, *, actor: User, include_scheduled: bool = False,
) -> tuple[int, date | None, date | None]:
    """Planifica las tareas abiertas de la iniciativa por sus días laborables.

    Orden: el de la lista del proyecto (``sort_rank`` y luego id). Sin
    ``include_scheduled`` sólo se tocan las que no tienen día. No se tocan
    hechas, retiradas, en espera ni plantillas recurrentes.
    """
    query = _open_phase_tasks(phase.id)
    if not include_scheduled:
        query = query.where(Task.scheduled_date.is_(None))
    tasks = list((await db.execute(query)).scalars().all())
    if not tasks:
        return 0, None, None
    owner = await roadmap_owner(db, phase.owner_id, phase.project_id)
    days = spread_days(await plannable_days(db, phase, owner), len(tasks))
    for task, day in zip(tasks, days):
        if task.scheduled_date != day:
            await update_task_write(db, task, {"scheduled_date": day}, actor=actor)
    return len(tasks), days[0], days[-1]


def shifted_day(
    day: date, *, delta: int, lo: date | None, hi: date | None, is_working,
) -> date | None:
    """Nuevo día de una tarea al mover o estirar su iniciativa.

    Se desplaza ``delta`` días; si cae en fin de semana o festivo, al laborable
    siguiente (o al anterior si se movió hacia atrás). Con tramo (``lo``-``hi``),
    lo que queda fuera entra por el borde más cercano. None si no cabe.
    """
    day = day + timedelta(days=delta)
    step = -1 if delta < 0 else 1
    for _ in range(14):
        if is_working(day):
            break
        day += timedelta(days=step)
    if lo is not None and day < lo:
        day = lo
        while not is_working(day):
            day += timedelta(days=1)
    if hi is not None and day > hi:
        day = hi
        while not is_working(day):
            day -= timedelta(days=1)
    if (lo is not None and day < lo) or (hi is not None and day > hi) or not is_working(day):
        return None
    return day


async def shift_phase_tasks(
    db: AsyncSession, phase: ProjectPhase, *, old_start: date | None, old_due: date | None, actor: User,
) -> int:
    """Lleva con la iniciativa sus tareas planificadas de hoy en adelante.

    - Se mueve (inicio y fin, mismos días): las tareas se mueven esos días.
    - Se estira o acorta: las que quedan fuera entran por el borde más cercano.
    En un hito sólo se desplazan (sus tareas preparan la fecha, van antes).
    Nunca a un día pasado. Pasa por ``update_task`` (validaciones y Deshacer).
    """
    if phase.due_date is None or old_due is None:
        return 0
    new_due = as_day(phase.due_date)
    new_start = as_day(phase.start_date or phase.due_date)
    old_start = old_start or old_due
    delta_start = (new_start - old_start).days
    delta_due = (new_due - old_due).days
    if delta_start == 0 and delta_due == 0:
        return 0
    today = business_today()
    tasks = [t for t in (await db.execute(
        _open_phase_tasks(phase.id).where(Task.scheduled_date >= today)
    )).scalars().all()]
    if not tasks:
        return 0
    moving = delta_start == delta_due
    milestone = phase.phase_type == PhaseType.milestone
    owner = await roadmap_owner(db, phase.owner_id, phase.project_id)
    span_from = min(today, new_start) - timedelta(days=31)
    span_to = max(new_due, max(t.scheduled_date for t in tasks)) + timedelta(days=62)
    holidays = set(await holidays_for(db, owner, span_from, span_to))

    def is_working(day: date) -> bool:
        return day.weekday() < 5 and day not in holidays

    lo = today if milestone else max(new_start, today)
    hi = None if milestone else new_due
    moved = 0
    for task in tasks:
        target = shifted_day(
            task.scheduled_date, delta=delta_start if moving else 0, lo=lo, hi=hi, is_working=is_working,
        )
        if target is not None and target != task.scheduled_date:
            await update_task_write(db, task, {"scheduled_date": target}, actor=actor)
            moved += 1
    return moved


def phase_response(phase: ProjectPhase, **extra) -> ProjectPhaseResponse:
    owner = phase.__dict__.get("owner")  # sin lazy load fuera de contexto async
    return ProjectPhaseResponse(
        id=phase.id,
        name=phase.name,
        description=phase.description,
        order_index=phase.order_index,
        phase_type=phase.phase_type.value if phase.phase_type else "standard",
        start_date=phase.start_date,
        due_date=phase.due_date,
        completed_at=phase.completed_at,
        status=phase.status.value,
        color=phase.color,
        owner_id=phase.owner_id,
        owner_name=owner.full_name if owner is not None else None,
        show_in_week=bool(phase.show_in_week) if phase.show_in_week is not None else True,
        project_id=phase.project_id,
        created_at=phase.created_at,
        updated_at=phase.updated_at,
        **extra,
    )
