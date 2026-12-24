from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy import String, and_, func, literal, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.core.modules import is_enabled
from backend.db.database import get_db
from backend.db.models import User, UserRole, Client, ClientDocEntry, ClientDocument, Project, Task, Lead, InboxNote, WeeklyDigest
from backend.services.digest_access import digest_visibility_clause
from backend.api.deps import get_current_user

router = APIRouter(prefix="/api/search", tags=["search"])


def _user_has_module(user: User, module: str) -> bool:
    """Check if a non-admin user has read access to a module."""
    if not is_enabled(module):
        return False
    if user.role == UserRole.admin:
        return True
    return any(p.module == module and p.can_read for p in user.permissions)


_ACCENTS = ("áàäâéèëêíìïîóòöôúùüûñç", "aaaaeeeeiiiioooouuuunc")


def _folded(column):
    return func.translate(func.lower(func.coalesce(column, "")), *_ACCENTS)


async def _search_docs(db: AsyncSession, q: str) -> list[dict]:
    """Documentación de clientes: notas, enlaces, archivos y carpetas de Drive.

    Cada palabra puede casar con el título, el texto, el tema o el cliente, sin
    acentos ni mayúsculas: «contrato sage» encuentra el contrato de Sage. Sólo el
    nombre del cliente no basta: saldría toda su documentación.
    """
    words = q.lower().translate(str.maketrans(*_ACCENTS)).split()[:6]
    patterns = ["%" + w.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%" for w in words]

    def matches(*columns, client=None):
        folded = [_folded(column) for column in columns]
        extra = [_folded(client)] if client is not None else []
        return and_(
            *[or_(*[text.like(pattern) for text in folded + extra]) for pattern in patterns],
            or_(*[text.like(pattern) for pattern in patterns for text in folded]),
        )

    if not patterns:
        return []
    found: list[dict] = []
    # «drive sage»: la carpeta del cliente.
    drive = literal("carpeta de drive")
    for row in (await db.execute(
        select(Client.id, Client.name, Client.drive_url)
        .where(Client.drive_url.is_not(None), matches(drive, client=Client.name))
        .order_by(Client.name, Client.id).limit(5)
    )).all():
        found.append({"kind": "drive", "id": row.id, "title": "Carpeta de Drive", "topic": None,
                      "url": row.drive_url, "client_id": row.id, "client_name": row.name})
    for row in (await db.execute(
        select(ClientDocEntry.id, ClientDocEntry.kind, ClientDocEntry.title, ClientDocEntry.topic,
               ClientDocEntry.url, ClientDocEntry.client_id, Client.name.label("client_name"))
        .join(Client, Client.id == ClientDocEntry.client_id)
        .where(matches(ClientDocEntry.title, ClientDocEntry.body, ClientDocEntry.url, ClientDocEntry.topic, client=Client.name))
        # Primero lo que casa por título.
        .order_by(matches(ClientDocEntry.title).desc(), ClientDocEntry.pinned.desc(),
                  ClientDocEntry.updated_at.desc(), ClientDocEntry.id.desc())
        .limit(5)
    )).all():
        found.append({"kind": row.kind, "id": row.id, "title": row.title, "topic": row.topic,
                      "url": row.url, "client_id": row.client_id, "client_name": row.client_name})
    for row in (await db.execute(
        select(ClientDocument.id, ClientDocument.name.label("title"), ClientDocument.topic,
               ClientDocument.client_id, Client.name.label("client_name"))
        .join(Client, Client.id == ClientDocument.client_id)
        .where(matches(ClientDocument.name, ClientDocument.description, ClientDocument.topic, client=Client.name))
        .order_by(ClientDocument.created_at.desc(), ClientDocument.id.desc())
        .limit(5)
    )).all():
        found.append({"kind": "file", "id": row.id, "title": row.title, "topic": row.topic,
                      "url": None, "client_id": row.client_id, "client_name": row.client_name})
    return found


@router.get("")
async def global_search(
    q: str = Query(..., min_length=2),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    pattern = f"%{escaped}%"

    results: dict = {}
    can_read_clients = _user_has_module(current_user, "clients")

    # Clients — requires "clients" module
    if can_read_clients:
        client_result = await db.execute(
            select(Client.id, Client.name, Client.company, Client.status)
            .where(or_(Client.name.ilike(pattern), Client.company.ilike(pattern)))
            .order_by(Client.name, Client.id)
            .limit(5)
        )
        results["clients"] = [
            {"id": row.id, "name": row.name, "company": row.company, "status": row.status.value}
            for row in client_result.all()
        ]
    else:
        results["clients"] = []

    results["docs"] = await _search_docs(db, q) if can_read_clients else []

    # Projects — requires "projects" module
    if _user_has_module(current_user, "projects"):
        client_name = (
            Client.name.label("client_name") if can_read_clients
            else literal(None).cast(String).label("client_name")
        )
        project_query = (
            select(Project.id, Project.name, Project.status, client_name)
            .where(Project.name.ilike(pattern))
            .order_by(Project.name, Project.id)
            .limit(5)
        )
        if can_read_clients:
            project_query = project_query.join(Client, Project.client_id == Client.id)
        project_result = await db.execute(project_query)
        results["projects"] = [
            {"id": row.id, "name": row.name, "client_name": row.client_name, "status": row.status.value}
            for row in project_result.all()
        ]
    else:
        results["projects"] = []

    # Tasks — requires "tasks" module
    if _user_has_module(current_user, "tasks"):
        client_name = (
            Client.name.label("client_name") if can_read_clients
            else literal(None).cast(String).label("client_name")
        )
        task_query = (
            select(Task.id, Task.title, Task.status, client_name)
            .where(Task.retired_at.is_(None), Task.title.ilike(pattern))
            .order_by(Task.title, Task.id)
            .limit(5)
        )
        if can_read_clients:
            task_query = task_query.outerjoin(Client, Task.client_id == Client.id)
        task_result = await db.execute(task_query)
        results["tasks"] = [
            {"id": row.id, "title": row.title, "client_name": row.client_name, "status": row.status.value}
            for row in task_result.all()
        ]
    else:
        results["tasks"] = []

    # Leads — requires "leads" module
    if _user_has_module(current_user, "leads"):
        lead_result = await db.execute(
            select(Lead.id, Lead.company_name, Lead.contact_name, Lead.status)
            .where(or_(Lead.company_name.ilike(pattern), Lead.contact_name.ilike(pattern)))
            .order_by(Lead.company_name, Lead.id)
            .limit(5)
        )
        results["leads"] = [
            {"id": row.id, "company_name": row.company_name, "contact_name": row.contact_name, "status": row.status.value}
            for row in lead_result.all()
        ]
    else:
        results["leads"] = []

    # Resúmenes — por nombre del cliente; los que la persona puede abrir.
    if _user_has_module(current_user, "digests"):
        digest_query = (
            select(WeeklyDigest.id, WeeklyDigest.period_start, WeeklyDigest.period_end, Client.name.label("client_name"))
            .join(Client, WeeklyDigest.client_id == Client.id)
            .where(Client.name.ilike(pattern))
            .order_by(WeeklyDigest.period_end.desc(), WeeklyDigest.id.desc())
            .limit(5)
        )
        visibility = digest_visibility_clause(current_user)
        if visibility is not None:
            digest_query = digest_query.where(visibility)
        results["digests"] = [
            {"id": row.id, "client_name": row.client_name,
             "period_start": row.period_start.isoformat(), "period_end": row.period_end.isoformat()}
            for row in (await db.execute(digest_query)).all()
        ]
    else:
        results["digests"] = []

    # Notas por aclarar — sólo las propias, como en /inbox.
    if _user_has_module(current_user, "tasks"):
        note_result = await db.execute(
            select(InboxNote.id, InboxNote.raw_text, InboxNote.status)
            .where(InboxNote.user_id == current_user.id, InboxNote.raw_text.ilike(pattern))
            .order_by(InboxNote.created_at.desc(), InboxNote.id.desc())
            .limit(5)
        )
        results["notes"] = [
            {"id": row.id, "text": row.raw_text[:140], "status": row.status.value}
            for row in note_result.all()
        ]
    else:
        results["notes"] = []

    return results
