"""Engine v1 desde la ficha del cliente (docs/integracion-engine-v1.md).

Permisos como el resto de Ajustes del cliente: ver la tarjeta y el enlace pide
lectura de ``clients``; listar los clientes de Engine, enlazar, crear,
desenlazar y «Actualizar» piden escritura de ``clients`` (cada una llama a
Engine). Sin ``ENGINE_INTEGRATION_URL``/``ENGINE_INTEGRATION_KEY``, lo que llama
a Engine responde 503 ``engine_not_configured`` y la vista lo dice
(``configured: false``); nunca un 500.

Los errores de Engine salen como ``{"detail": {"code", "message"}}`` con el
mensaje en español (``engine_integration.EngineError``).
"""
from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api.deps import get_client_or_404, require_module
from backend.core.rate_limiter import engine_refresh_limiter
from backend.db.database import get_db
from backend.db.models import User
from backend.services import engine_integration, engine_sync
from backend.services.engine_integration import EngineError

logger = logging.getLogger(__name__)

router = APIRouter(tags=["engine-v1"])

# «Actualizar» por persona y minuto: son dos llamadas a Engine.
REFRESH_PER_MINUTE = 6


class LinkBody(BaseModel):
    engine_client_id: UUID


class CreateBody(BaseModel):
    domain: str | None = Field(default=None, max_length=255)

    @field_validator("domain")
    @classmethod
    def _domain(cls, value: str | None) -> str | None:
        value = (value or "").strip().lower()
        return value or None


def _http(exc: EngineError) -> HTTPException:
    return HTTPException(status_code=exc.status, detail={"code": exc.code, "message": exc.message})


def _conflict(code: str, message: str) -> HTTPException:
    return HTTPException(status_code=409, detail={"code": code, "message": message})


async def _save_link(db: AsyncSession, client_id: int, engine) -> None:
    """Guarda el enlace; si otro cliente lo ha enlazado a la vez (único en BD), 409."""
    try:
        await engine_sync.save_link(db, client_id, engine)
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise _conflict("engine_client_linked_elsewhere",
                        "Ese cliente de Engine acaba de enlazarse a otro cliente de The Agency.") from exc


@router.get("/api/engine-v1/clients")
async def list_engine_clients(_user: User = Depends(require_module("clients", write=True))):
    """Clientes de Engine para el selector «Cliente en Engine» (con a quién están enlazados)."""
    try:
        async with engine_integration.open_api() as api:
            clients = await api.list_clients()
    except EngineError as exc:
        raise _http(exc) from exc
    return {"clients": [client.as_dict() for client in sorted(clients, key=lambda c: c.name.lower())]}


@router.get("/api/clients/{client_id}/engine")
async def get_client_engine(
    client_id: int,
    db: AsyncSession = Depends(get_db),
    _user: User = Depends(require_module("clients")),
):
    """Enlace y última foto guardada. No llama a Engine."""
    client = await get_client_or_404(client_id, db)
    return await engine_sync.client_view(db, client)


async def _refresh_after_link(db: AsyncSession, client_id: int, engine_client_id: UUID) -> None:
    """Primera foto justo después de enlazar; si falla, ya la traerá el job."""
    try:
        async with engine_integration.open_api() as api:
            await engine_sync.refresh(db, api, client_id, engine_client_id)
    except EngineError as exc:
        logger.info("Engine v1 first snapshot deferred client_id=%s code=%s", client_id, exc.code)


@router.put("/api/clients/{client_id}/engine/link")
async def link_client_engine(
    client_id: int,
    body: LinkBody,
    db: AsyncSession = Depends(get_db),
    _user: User = Depends(require_module("clients", write=True)),
):
    """Enlaza con un cliente de Engine que ya existe (``PUT …/link`` en Engine)."""
    client = await get_client_or_404(client_id, db)
    other = await engine_sync.linked_elsewhere(db, body.engine_client_id, client.id)
    if other is not None:
        raise _conflict("engine_client_linked_elsewhere",
                        f"Ese cliente de Engine ya está enlazado a «{other.name}» en The Agency. Desenlázalo allí primero.")
    previous = client.engine_client_id
    try:
        async with engine_integration.open_api() as api:
            if previous is not None and previous != body.engine_client_id:
                # Engine admite un único cliente por agency_client_id: primero se suelta el anterior.
                await api.unlink(previous)
            try:
                linked = await api.link(body.engine_client_id, client.id)
            except EngineError:
                if previous is not None and previous != body.engine_client_id:
                    try:
                        await api.link(previous, client.id)  # deja Engine como estaba
                    except EngineError:
                        logger.warning("Engine v1 could not restore previous link client_id=%s", client.id)
                raise
    except EngineError as exc:
        raise _http(exc) from exc
    await _save_link(db, client.id, linked)
    await _refresh_after_link(db, client.id, linked.engine_client_id)
    await db.refresh(client)
    return await engine_sync.client_view(db, client)


@router.post("/api/clients/{client_id}/engine", status_code=201)
async def create_client_in_engine(
    client_id: int,
    body: CreateBody,
    db: AsyncSession = Depends(get_db),
    _user: User = Depends(require_module("clients", write=True)),
):
    """«Crear en Engine»: cliente mínimo con el nombre de aquí, ya enlazado (``POST /clients``)."""
    client = await get_client_or_404(client_id, db)
    if client.engine_client_id is not None:
        raise _conflict("already_linked", "Este cliente ya está enlazado a Engine. Desenlázalo antes de crear otro.")
    try:
        async with engine_integration.open_api() as api:
            created = await api.create(client.name, client.id, body.domain)
    except EngineError as exc:
        raise _http(exc) from exc
    other = await engine_sync.linked_elsewhere(db, created.engine_client_id, client.id)
    if other is not None:  # imposible salvo datos corruptos en Engine; no pisar el enlace de otro
        raise _conflict("engine_client_linked_elsewhere", f"Engine ha devuelto un cliente ya enlazado a «{other.name}».")
    await _save_link(db, client.id, created)
    await _refresh_after_link(db, client.id, created.engine_client_id)
    await db.refresh(client)
    return await engine_sync.client_view(db, client)


@router.delete("/api/clients/{client_id}/engine/link")
async def unlink_client_engine(
    client_id: int,
    db: AsyncSession = Depends(get_db),
    _user: User = Depends(require_module("clients", write=True)),
):
    """«Desenlazar»: suelta el enlace en Engine y aquí, y borra la foto guardada."""
    client = await get_client_or_404(client_id, db)
    if client.engine_client_id is not None:
        try:
            async with engine_integration.open_api() as api:
                await api.unlink(client.engine_client_id)
        except EngineError as exc:
            raise _http(exc) from exc
        await engine_sync.clear_link(db, client.id)
        await db.commit()
        await db.refresh(client)
    return await engine_sync.client_view(db, client)


@router.post("/api/clients/{client_id}/engine/refresh")
async def refresh_client_engine(
    client_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_module("clients", write=True)),
):
    """«Actualizar»: trae ya el resumen y las alertas de este cliente (lo mismo que el job)."""
    client = await get_client_or_404(client_id, db)
    if client.engine_client_id is None:
        raise _conflict("not_linked", "Este cliente no está enlazado a Engine.")
    engine_refresh_limiter.check(user.id, REFRESH_PER_MINUTE, 60)
    try:
        async with engine_integration.open_api() as api:
            stored = await engine_sync.refresh(db, api, client.id, client.engine_client_id)
    except EngineError as exc:
        raise _http(exc) from exc
    if not stored:
        raise _conflict("link_changed", "El enlace con Engine ha cambiado mientras se actualizaba. Vuelve a intentarlo.")
    await db.refresh(client)
    return await engine_sync.client_view(db, client)
