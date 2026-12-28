"""Acceso limitado por cliente y por función.

Una persona con fila en ``user_client_limits`` sólo entra en los clientes de
``user_client_access`` y sólo por las rutas de ``LIMITED_ROUTES``. Todo lo demás está
cerrado: una ruta nueva nace cerrada para ella y abrirla es añadirla aquí a propósito.
Encima siguen mandando los permisos por módulo de siempre (``require_module``).
"""
from __future__ import annotations

from collections.abc import Iterable

from fastapi import HTTPException, Request
from sqlalchemy import delete, exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.db.models import Client, ClientStatus, User, UserClientAccess, UserClientLimit

# Funciones que se pueden dar a una persona limitada, y en cuáles puede escribir.
LIMITED_MODULES = frozenset({"clients", "projects", "tasks", "digests", "web"})
LIMITED_WRITE_MODULES = frozenset({"tasks"})

# (método, ruta). Las de un cliente llevan SIEMPRE {client_id} en la ruta: es lo que
# se compara con sus clientes. No añadas una que reciba el cliente de otra forma ni una
# que devuelva importes, horas, comentarios o notas internas.
LIMITED_ROUTES = frozenset({
    ("GET", "/api/auth/me"),
    ("POST", "/api/auth/change-password"),
    ("POST", "/api/auth/logout"),
    ("GET", "/api/portal/clients"),
    ("GET", "/api/portal/clients/{client_id}/projects"),
    ("GET", "/api/portal/clients/{client_id}/tasks"),
    ("POST", "/api/portal/clients/{client_id}/tasks"),
    ("PATCH", "/api/portal/clients/{client_id}/tasks/{task_id}"),
    ("GET", "/api/portal/clients/{client_id}/reports"),
    ("GET", "/api/portal/clients/{client_id}/reports/{digest_id}/pdf"),
    ("GET", "/api/clients/{client_id}/metrics"),
    ("GET", "/api/clients/{client_id}/metrics/analytics"),
    ("POST", "/api/clients/{client_id}/metrics/pagespeed"),
    ("GET", "/api/clients/{client_id}/web/uptime-targets"),
    ("GET", "/api/clients/{client_id}/web/health"),
})


async def limited_client_ids(db: AsyncSession, user_id: int) -> frozenset[int] | None:
    """None si no tiene límite. Un cliente que pasa a Antiguo deja de verse."""
    rows = (await db.execute(
        select(UserClientLimit.user_id, Client.id)
        .outerjoin(UserClientAccess, UserClientAccess.user_id == UserClientLimit.user_id)
        .outerjoin(Client, (Client.id == UserClientAccess.client_id) & (Client.status != ClientStatus.finished))
        .where(UserClientLimit.user_id == user_id)
    )).all()
    if not rows:
        return None
    return frozenset(client_id for _user, client_id in rows if client_id is not None)


def enforce(request: Request, user: User) -> None:
    allowed = user.limited_client_ids
    if allowed is None:
        return
    path = getattr(request.scope.get("route"), "path", None)
    if (request.method, path) not in LIMITED_ROUTES:
        raise HTTPException(status_code=403, detail="Tu acceso no incluye esta sección")
    if "{client_id}" in path:
        raw = str(request.path_params.get("client_id", ""))
        if not raw.isdecimal() or int(raw) not in allowed:
            raise HTTPException(status_code=404, detail="Client not found")


def is_team():
    """Cláusula: personas sin límite. Quien sólo ve un cliente no cuenta como equipo
    (capacidad, horas, cierres del día)."""
    return ~exists().where(UserClientLimit.user_id == User.id)


async def attach(db: AsyncSession, users: Iterable[User]) -> None:
    """Rellena ``limited_client_ids`` con TODO lo asignado (también clientes antiguos)."""
    by_id = {user.id: user for user in users}
    granted: dict[int, list[int]] = {}
    for user_id, client_id in (await db.execute(
        select(UserClientLimit.user_id, UserClientAccess.client_id)
        .outerjoin(UserClientAccess, UserClientAccess.user_id == UserClientLimit.user_id)
        .where(UserClientLimit.user_id.in_(by_id))
    )).all():
        granted.setdefault(user_id, [])
        if client_id is not None:
            granted[user_id].append(client_id)
    for user_id, user in by_id.items():
        user.limited_client_ids = sorted(granted[user_id]) if user_id in granted else None


async def set_client_ids(db: AsyncSession, user_id: int, client_ids: list[int] | None) -> None:
    """Sustituye el límite. None lo quita. No hace commit; valida antes de tocar nada."""
    wanted = sorted(set(client_ids or []))
    if client_ids is not None and not wanted:
        raise HTTPException(status_code=422, detail="Elige al menos un cliente")
    found = set(await db.scalars(select(Client.id).where(Client.id.in_(wanted))))
    if found != set(wanted):
        raise HTTPException(status_code=422, detail="Alguno de los clientes no existe")
    await db.execute(delete(UserClientLimit).where(UserClientLimit.user_id == user_id))
    if client_ids is None:
        return
    db.add(UserClientLimit(user_id=user_id))
    await db.flush()
    db.add_all(UserClientAccess(user_id=user_id, client_id=client_id) for client_id in wanted)
    await db.flush()


def check_limited_permissions(items) -> None:
    """Una persona limitada sólo puede tener las funciones preparadas para ella."""
    for item in items:
        if item.module not in LIMITED_MODULES:
            raise HTTPException(422, f"«{item.module}» no se puede dar con acceso limitado a clientes")
        if item.can_write and item.module not in LIMITED_WRITE_MODULES:
            raise HTTPException(422, f"Con acceso limitado a clientes, «{item.module}» es sólo de lectura")
