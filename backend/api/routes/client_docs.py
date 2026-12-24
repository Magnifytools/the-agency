"""Documentación de un cliente (pestaña "Documentación" de la ficha).

Notas y enlaces ordenados por temas. Los archivos tienen sus rutas en
``clients.py`` (``/documents``) y comparten temas. Leer: lectura de ``clients``;
escribir: escritura de ``clients``. Entra en el Deshacer (hija del cliente). No
la lee la IA ni el MCP, y no es sitio para contraseñas (Accesos).
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api.deps import require_module
from backend.db.database import get_db
from backend.db.models import ClientDocEntry, User
from backend.schemas.client_doc import ClientDocCreate, ClientDocResponse, ClientDocUpdate
from backend.services.scope_requests import require_client

router = APIRouter(prefix="/api/clients/{client_id}/docs", tags=["client-docs"])


def _query():
    return select(
        ClientDocEntry, func.coalesce(User.short_name, User.full_name).label("updated_by_name"),
    ).outerjoin(User, User.id == func.coalesce(ClientDocEntry.updated_by, ClientDocEntry.created_by))


def _response(row) -> ClientDocResponse:
    entry, updated_by_name = row
    return ClientDocResponse(
        id=entry.id, client_id=entry.client_id, kind=entry.kind, topic=entry.topic, title=entry.title,
        body=entry.body, url=entry.url, pinned=entry.pinned, created_at=entry.created_at,
        updated_at=entry.updated_at, updated_by_name=updated_by_name,
    )


async def _load(db: AsyncSession, client_id: int, entry_id: int) -> ClientDocResponse:
    row = (await db.execute(_query().where(
        ClientDocEntry.id == entry_id, ClientDocEntry.client_id == client_id,
    ).execution_options(populate_existing=True))).one()
    return _response(row)


async def _locked(db: AsyncSession, client_id: int, entry_id: int) -> ClientDocEntry:
    entry = (await db.execute(select(ClientDocEntry).where(
        ClientDocEntry.id == entry_id, ClientDocEntry.client_id == client_id,
    ).with_for_update())).scalar_one_or_none()
    if entry is None:
        raise HTTPException(404, "No se encontró en la documentación de este cliente")
    return entry


@router.get("", response_model=list[ClientDocResponse])
async def list_docs(
    client_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_module("clients")),
):
    await require_client(db, client_id)
    rows = (await db.execute(_query().where(ClientDocEntry.client_id == client_id).order_by(
        ClientDocEntry.topic, ClientDocEntry.pinned.desc(), func.lower(ClientDocEntry.title), ClientDocEntry.id,
    ))).all()
    return [_response(row) for row in rows]


@router.post("", response_model=ClientDocResponse, status_code=201)
async def create_doc(
    client_id: int,
    body: ClientDocCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_module("clients", write=True)),
):
    await require_client(db, client_id)
    entry = ClientDocEntry(client_id=client_id, created_by=user.id, updated_by=user.id, **body.model_dump())
    db.add(entry)
    await db.commit()
    return await _load(db, client_id, entry.id)


@router.patch("/{entry_id}", response_model=ClientDocResponse)
async def update_doc(
    client_id: int,
    entry_id: int,
    body: ClientDocUpdate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_module("clients", write=True)),
):
    entry = await _locked(db, client_id, entry_id)
    data = body.model_dump(exclude_unset=True)
    for field in ("title", "pinned"):
        if field in data and data[field] is None:
            del data[field]
    if entry.kind == "link" and "url" in data and not data["url"]:
        raise HTTPException(422, "Falta el enlace")
    if entry.kind == "note":
        if data.get("url"):
            raise HTTPException(422, "Una nota no lleva enlace propio: ponlo en el texto")
        data.pop("url", None)
        if "body" in data and not data["body"]:
            raise HTTPException(422, "Escribe el texto de la nota")
    for field, value in data.items():
        setattr(entry, field, value)
    # Fijar no es cambiar el contenido: no reescribe quién lo tocó por última vez.
    if set(data) - {"pinned"}:
        entry.updated_by = user.id
    await db.commit()
    return await _load(db, client_id, entry_id)


@router.delete("/{entry_id}", status_code=204)
async def delete_doc(
    client_id: int,
    entry_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_module("clients", write=True)),
):
    await db.delete(await _locked(db, client_id, entry_id))
    await db.commit()
