"""La vista de quien tiene el acceso limitado a unos clientes (services/client_access).

Cada respuesta lleva sólo lo que puede leer alguien de fuera del equipo: ni importes, ni
horas, ni comentarios, ni borradores. El cliente va siempre en la ruta: ``get_current_user``
lo compara con los suyos antes de llegar aquí. Un miembro sin límite puede usarlas igual,
con sus permisos por módulo.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api.deps import get_client_or_404, get_current_user, require_module
from backend.api.routes.digests import build_pdf_or_error, pdf_response
from backend.core.rate_limiter import pdf_export_limiter
from backend.db.database import get_db
from backend.db.models import (
    Client, ClientStatus, Project, ProjectPhase, ProjectStatus, Task, TaskStatus, User, UserRole,
)
from backend.services import client_share_links as links
from backend.services import digest_kpis, digest_seo_detail
from backend.services.domain_writes import create_task, lock_task_patch, update_task
from backend.services.notification_service import TASK_ASSIGNED, create_notification
from backend.services.task_notifications import task_link, task_readers
from backend.services.temporal import utc_now_naive

router = APIRouter(prefix="/api/portal", tags=["client-portal"])

DONE_VISIBLE_DAYS = 30
PortalStatus = Literal["pending", "in_progress", "in_review", "completed"]


def _day(value) -> str | None:
    return value.date().isoformat() if isinstance(value, datetime) else value.isoformat() if value else None


@router.get("/clients")
async def portal_clients(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    """Sus clientes, con lo justo para pintar la vista."""
    query = select(Client.id, Client.name, Client.website, Client.report_profile).order_by(Client.name)
    if user.client_limited:
        query = query.where(Client.id.in_(user.limited_client_ids))
    elif user.role != UserRole.admin and not any(p.module == "clients" and p.can_read for p in user.permissions):
        raise HTTPException(status_code=403, detail="Sin acceso de lectura al módulo: clients")
    else:
        query = query.where(Client.status != ClientStatus.finished)
    return [dict(row) for row in (await db.execute(query)).mappings()]


@router.get("/clients/{client_id}/projects")
async def portal_projects(client_id: int, db: AsyncSession = Depends(get_db),
                          _: User = Depends(require_module("projects"))):
    """Proyectos con su hoja de ruta y cuántas tareas van hechas. Sin horas ni importes."""
    await get_client_or_404(client_id, db)
    projects = (await db.execute(
        select(Project.id, Project.name, Project.status, Project.start_date, Project.target_end_date)
        .where(Project.client_id == client_id, Project.status != ProjectStatus.cancelled)
        .order_by((Project.status == ProjectStatus.completed), Project.name)
    )).all()
    ids = [p.id for p in projects]
    phases: dict[int, list[dict]] = {i: [] for i in ids}
    for ph in (await db.execute(
        select(ProjectPhase.id, ProjectPhase.project_id, ProjectPhase.name, ProjectPhase.phase_type,
               ProjectPhase.status, ProjectPhase.start_date, ProjectPhase.due_date)
        .where(ProjectPhase.project_id.in_(ids))
        .order_by(func.coalesce(ProjectPhase.start_date, ProjectPhase.due_date).asc().nulls_last(),
                  ProjectPhase.order_index, ProjectPhase.id)
    )).all():
        phases[ph.project_id].append({
            "id": ph.id, "name": ph.name, "milestone": ph.phase_type.value == "milestone",
            "status": ph.status.value, "start_date": _day(ph.start_date), "due_date": _day(ph.due_date),
        })
    counts = {row.project_id: row for row in (await db.execute(
        select(Task.project_id, func.count().label("total"),
               func.sum(case((Task.status == TaskStatus.completed, 1), else_=0)).label("done"))
        .where(Task.project_id.in_(ids), Task.retired_at.is_(None), Task.is_recurring.is_(False))
        .group_by(Task.project_id)
    )).all()}
    return [{
        "id": p.id, "name": p.name, "status": p.status.value,
        "start_date": _day(p.start_date), "target_end_date": _day(p.target_end_date),
        "tasks_total": counts[p.id].total if p.id in counts else 0,
        "tasks_done": int(counts[p.id].done) if p.id in counts else 0,
        "phases": phases[p.id],
    } for p in projects]


def _of_client(client_id: int):
    return or_(Task.client_id == client_id,
               Task.project_id.in_(select(Project.id).where(Project.client_id == client_id)))


async def _tasks(db: AsyncSession, client_id: int, *extra) -> list[dict]:
    rows = (await db.execute(
        select(Task.id, Task.title, Task.description, Task.status, Task.due_date, Task.scheduled_date,
               Task.completed_at, Project.name.label("project"),
               func.coalesce(User.short_name, User.full_name).label("assignee"))
        .outerjoin(Project, Project.id == Task.project_id)
        .outerjoin(User, User.id == Task.assigned_to)
        .where(_of_client(client_id), Task.retired_at.is_(None), Task.is_recurring.is_(False), *extra)
        .order_by((Task.status == TaskStatus.completed), Task.due_date.asc().nulls_last(), Task.id.desc())
    )).all()
    return [{
        "id": t.id, "title": t.title, "description": t.description, "status": t.status.value,
        "due_date": _day(t.due_date), "scheduled_date": _day(t.scheduled_date),
        "completed_at": _day(t.completed_at), "project": t.project, "assignee": t.assignee,
    } for t in rows]


@router.get("/clients/{client_id}/tasks")
async def portal_tasks(client_id: int, db: AsyncSession = Depends(get_db),
                       _: User = Depends(require_module("tasks"))):
    """Las abiertas y las cerradas en los últimos 30 días. Sin comentarios ni horas."""
    await get_client_or_404(client_id, db)
    since = utc_now_naive() - timedelta(days=DONE_VISIBLE_DAYS)
    return await _tasks(db, client_id, or_(Task.status != TaskStatus.completed, Task.completed_at >= since))


class PortalTaskCreate(BaseModel):
    model_config = {"extra": "forbid"}
    title: str = Field(min_length=1, max_length=255)
    description: Optional[str] = Field(None, max_length=10_000)
    due_date: Optional[date] = None

    @field_validator("title")
    @classmethod
    def _title(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Escribe un título")
        return value.strip()


class PortalTaskUpdate(BaseModel):
    model_config = {"extra": "forbid"}
    status: PortalStatus


@router.post("/clients/{client_id}/tasks", status_code=201)
async def portal_create_task(client_id: int, body: PortalTaskCreate, db: AsyncSession = Depends(get_db),
                             user: User = Depends(require_module("tasks", write=True))):
    """Una petición suya: entra pendiente y sin responsable, y avisa en la campana."""
    client = await get_client_or_404(client_id, db)
    client_name = client.name
    task = await create_task(db, {
        "title": body.title, "description": (body.description or "").strip() or None, "client_id": client_id,
        "due_date": datetime.combine(body.due_date, time()) if body.due_date else None,
    }, actor=user)
    task_id = task.id
    owners = await db.scalars(select(Project.owner_id).where(
        Project.client_id == client_id, Project.status == ProjectStatus.active, Project.owner_id.isnot(None)))
    admins = await db.scalars(select(User.id).where(User.role == UserRole.admin, User.is_active.is_(True)))
    for user_id in await task_readers(db, [*owners, *admins], exclude=user.id):
        await create_notification(
            db, user_id=user_id, type=TASK_ASSIGNED, title=f"{client_name}: «{body.title}»"[:200],
            message=f"{user.short_name or user.full_name} ha creado esta tarea. Falta asignarla.",
            link_url=task_link(task_id), entity_type="task", entity_id=task_id,
        )
    await db.commit()
    return (await _tasks(db, client_id, Task.id == task_id))[0]


@router.patch("/clients/{client_id}/tasks/{task_id}")
async def portal_update_task(client_id: int, task_id: int, body: PortalTaskUpdate,
                             db: AsyncSession = Depends(get_db),
                             user: User = Depends(require_module("tasks", write=True))):
    """Sólo el estado, con las mismas reglas de revisión y dependencias que el equipo."""
    if not await _tasks(db, client_id, Task.id == task_id):
        raise HTTPException(status_code=404, detail="Task not found")
    data = {"status": TaskStatus(body.status)}
    task = await lock_task_patch(db, task_id, data)
    await update_task(db, task, data, actor=user)
    await db.commit()
    return (await _tasks(db, client_id, Task.id == task_id))[0]


@router.get("/clients/{client_id}/reports")
async def portal_reports(client_id: int, db: AsyncSession = Depends(get_db),
                         _: User = Depends(require_module("digests"))):
    """Los reportes ENTREGADOS, igual que en el enlace del cliente. Ningún borrador."""
    await get_client_or_404(client_id, db)
    return await links.delivered_digests(db, client_id)


@router.get("/clients/{client_id}/reports/{digest_id}/pdf")
async def portal_report_pdf(client_id: int, digest_id: int, db: AsyncSession = Depends(get_db),
                            user: User = Depends(require_module("digests"))):
    client = await get_client_or_404(client_id, db)
    client_name = client.name
    pdf_export_limiter.check(user.id, max_requests=10, window_seconds=60)
    digest = await links.delivered_digest(db, client_id, digest_id)
    if digest is None:
        raise HTTPException(status_code=404, detail="Reporte no encontrado")
    seo = await digest_seo_detail.seo_for_render(db, digest, may_compute=False)
    kpis = await digest_kpis.for_digest(db, digest, may_compute=False)
    data, filename = await build_pdf_or_error(digest, client_name, seo=seo, kpis=kpis)
    return pdf_response(data, filename)
