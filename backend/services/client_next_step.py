"""Siguiente paso de cada cliente: qué hay que hacer, quién lo lleva y para cuándo.

Pone nombre y fecha al motivo principal del estado (``client_status``) con lo que ya
hay guardado: la tarea que más tiempo lleva vencida, el seguimiento sin hacer, el
responsable del resumen o el del proyecto. Si nada preocupa, la próxima tarea con
fecha. Cada dato pide leer su fuente; ``owner_visible`` distingue «nadie lo lleva»
de «quien mira no puede saberlo». Consultas por lotes, sin tablas propias.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta

from sqlalchemy import and_, func, select
from sqlalchemy.orm import aliased

from backend.db.models import (
    ACTIVE_TASK_STATUSES,
    ClientReportPolicy,
    Project,
    ProjectStatus,
    Task,
    TaskStatus,
    User,
)
from backend.services.temporal import business_today

# Lo que mira cada paso de tarea; el resto de motivos no son una tarea.
TASK_KINDS = ("overdue", "followup", "next")
DIGEST_KINDS = ("digest_monthly", "digest_weekly")


def _name():
    return func.coalesce(func.nullif(User.short_name, ""), User.full_name)


async def _first_tasks(db, client_ids: list[int], kind: str, today: date) -> dict[int, dict]:
    """La primera tarea de cada cliente para ese motivo (las mismas que cuenta el estado)."""
    due = func.date(Task.due_date)
    if kind == "overdue":
        when, extra = due, (due < today, Task.status != TaskStatus.waiting)
    elif kind == "followup":
        when, extra = Task.follow_up_date, (Task.follow_up_date < today, Task.status == TaskStatus.waiting)
    else:
        when = func.coalesce(due, Task.scheduled_date)
        extra = (when >= today, Task.status != TaskStatus.waiting)
    blocker = aliased(Task)
    rows = (await db.execute(
        select(Task.client_id, Task.id, Task.title, Task.waiting_for, when.label("when"),
               _name().label("owner"), blocker.id.label("blocker_id"), blocker.title.label("blocker_title"))
        .outerjoin(User, User.id == Task.assigned_to)
        .outerjoin(blocker, and_(
            blocker.id == Task.depends_on, blocker.status.in_(ACTIVE_TASK_STATUSES), blocker.retired_at.is_(None),
        ))
        .where(Task.client_id.in_(client_ids), Task.retired_at.is_(None), Task.is_recurring.is_(False),
               Task.status.in_(ACTIVE_TASK_STATUSES), *extra)
        .distinct(Task.client_id).order_by(Task.client_id, when, Task.id)
    )).all()
    return {r.client_id: {
        "kind": kind, "title": r.title, "task_id": r.id, "owner": r.owner, "owner_visible": True,
        "date": r.when.isoformat(), "waiting_for": r.waiting_for if kind == "followup" else None,
        "blocked_by": {"id": r.blocker_id, "title": r.blocker_title} if r.blocker_id else None,
    } for r in rows}


async def _project_owners(db, client_ids: list[int]) -> dict[int, str]:
    """Responsables de los proyectos activos del cliente, sin repetir."""
    rows = (await db.execute(
        select(Project.client_id, _name().label("owner"))
        .join(User, User.id == Project.owner_id)
        .where(Project.client_id.in_(client_ids), Project.status == ProjectStatus.active)
        .distinct().order_by(Project.client_id, "owner")
    )).all()
    names: dict[int, list[str]] = {}
    for client_id, owner in rows:
        names.setdefault(client_id, []).append(owner)
    return {client_id: " y ".join(owners) if len(owners) < 3 else f"{owners[0]} y {len(owners) - 1} más"
            for client_id, owners in names.items()}


async def _digest_owners(db, client_ids: list[int]) -> dict[int, str]:
    return {client_id: owner for client_id, owner in (await db.execute(
        select(ClientReportPolicy.client_id, _name())
        .join(User, User.id == ClientReportPolicy.responsible_user_id)
        .where(ClientReportPolicy.client_id.in_(client_ids))
    )).all()}


async def attach_next_steps(db, rows: list[dict], viewer, today: date, *, grace_days: int) -> None:
    """Rellena ``next_step`` en cada fila de la cartera a partir de ``main_reason``.

    Sin motivo, la próxima tarea con fecha; sin permiso de tareas (o sin ninguna),
    ``None``: no se inventa un paso.
    """
    by_kind: dict[str, list[int]] = {}
    for row in rows:
        by_kind.setdefault(row["main_reason"] or "next", []).append(row["client_id"])

    tasks: dict[int, dict] = {}
    if viewer.tasks:
        for kind in TASK_KINDS:
            if by_kind.get(kind):
                tasks.update(await _first_tasks(db, by_kind[kind], kind, today))
    digest_ids = [cid for kind in DIGEST_KINDS for cid in by_kind.get(kind, [])]
    digest_owners = await _digest_owners(db, digest_ids) if digest_ids else {}
    other_ids = [cid for kind, ids in by_kind.items() if kind not in (*TASK_KINDS, *DIGEST_KINDS) for cid in ids]
    project_owners = await _project_owners(db, other_ids) if other_ids and viewer.projects else {}

    for row in rows:
        client_id, kind = row["client_id"], row["main_reason"]
        if kind is None or kind in TASK_KINDS:
            row["next_step"] = tasks.get(client_id)
            continue
        step = {"kind": kind, "title": None, "task_id": None, "owner": project_owners.get(client_id),
                "owner_visible": viewer.projects, "date": None, "waiting_for": None, "blocked_by": None}
        if kind in DIGEST_KINDS:
            signal = next(d for d in row["digests"] if f"digest_{d['cadence']}" == kind)
            deadline = date.fromisoformat(signal["expected_period_end"]) + timedelta(days=grace_days)
            step.update(owner=digest_owners.get(client_id), owner_visible=True, date=deadline.isoformat())
        elif kind in ("web_down", "web_blocked"):
            since = row["uptime"]["down_since" if kind == "web_down" else "blocked_since"]
            step["date"] = business_today(now=datetime.fromisoformat(since)).isoformat()
        elif kind in ("seo", "seo_stale"):
            step["date"] = row["seo"]["as_of"]
        row["next_step"] = step
