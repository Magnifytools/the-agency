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

from backend.db.models import ProjectPhase, Task, TaskStatus, User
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


async def plannable_days(db: AsyncSession, phase: ProjectPhase, owner: User | None) -> list[date]:
    """Días laborables de la iniciativa desde hoy (los pasados no se planifican)."""
    if phase.due_date is None:
        raise HTTPException(422, "Pon fecha de fin a la iniciativa para repartir sus tareas")
    end = as_day(phase.due_date)
    start = as_day(phase.start_date or phase.due_date)
    today = business_today()
    start = max(start, today)
    if end < start:
        raise HTTPException(422, "La iniciativa ya ha terminado: cambia sus fechas para repartir las tareas")
    holidays = set(await holidays_for(db, owner, start, end))
    days = working_days(start, end, holidays)
    if not days:
        raise HTTPException(422, "La iniciativa no tiene días laborables por delante")
    return days


async def distribute_phase_tasks(
    db: AsyncSession, phase: ProjectPhase, *, actor: User, include_scheduled: bool = False,
) -> tuple[int, date | None, date | None]:
    """Planifica las tareas abiertas de la iniciativa por sus días laborables.

    Orden: el de la lista del proyecto (``sort_rank`` y luego id). Sin
    ``include_scheduled`` sólo se tocan las que no tienen día. No se tocan
    hechas, retiradas, en espera ni plantillas recurrentes.
    """
    query = (
        select(Task)
        .where(
            Task.phase_id == phase.id,
            Task.retired_at.is_(None),
            Task.is_recurring.is_(False),
            Task.status.notin_([TaskStatus.completed, TaskStatus.waiting]),
        )
        .options(noload("*"))
        .order_by(Task.sort_rank.collate("C").asc().nullslast(), Task.id.asc())
    )
    if not include_scheduled:
        query = query.where(Task.scheduled_date.is_(None))
    tasks = list((await db.execute(query)).scalars().all())
    if not tasks:
        return 0, None, None
    owner = None
    if phase.owner_id:
        owner = await db.get(User, phase.owner_id)
    days = spread_days(await plannable_days(db, phase, owner), len(tasks))
    for task, day in zip(tasks, days):
        if task.scheduled_date != day:
            await update_task_write(db, task, {"scheduled_date": day}, actor=actor)
    return len(tasks), days[0], days[-1]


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
