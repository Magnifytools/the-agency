"""Fichas de Google Business de un cliente.

Ver las enlazadas: lectura de `clients`. Elegir, añadir o quitar: escritura de
`clients` (como Bing o Engine: los SEO, no sólo admins). Sólo se enlaza una ficha
que alguna cuenta conectada ve. Se escribe con `delete()`/`insert`: fuera del
Deshacer (tiene sus propios botones). Mismo 404 que `/{id}/status`.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api.deps import get_client_or_404, require_module
from backend.db.database import get_db
from backend.db.models import ClientGbpLocation, GbpConnection, GbpLocationSync, User
from backend.services import gbp_service

router = APIRouter(prefix="/api/clients", tags=["client-gbp"])


class LinkBody(BaseModel):
    location_name: str = Field(pattern=r"^locations/[0-9]{1,30}$")


def _conflict(code: str, message: str) -> HTTPException:
    return HTTPException(status_code=409, detail={"code": code, "message": message})


async def _visible(db: AsyncSession) -> dict[str, dict]:
    accounts = await gbp_service.connected_accounts(db)
    if not accounts:
        raise _conflict("not_connected", "Ninguna cuenta de Google Business está conectada (Ajustes).")
    await db.commit()  # sin transacción abierta mientras se llama a Google
    seen, broken = await gbp_service.visible_locations(accounts)
    await gbp_service.mark_reconnect(db, broken)
    if broken and not seen:
        raise _conflict("reconnect_required", "La cuenta de Google Business hay que volver a conectarla (Ajustes).")
    return seen


async def _linked(db: AsyncSession, client_id: int) -> list[dict]:
    rows = (await db.scalars(
        select(ClientGbpLocation).where(ClientGbpLocation.client_id == client_id)
        .order_by(ClientGbpLocation.linked_at, ClientGbpLocation.location_name)
    )).all()
    states = {s.location_name: s for s in (await db.scalars(
        select(GbpLocationSync).where(GbpLocationSync.location_name.in_([r.location_name for r in rows]))
    )).all()} if rows else {}
    return [
        {
            "location_name": r.location_name,
            "title": r.title,
            "address": r.address,
            "website": r.website,
            "linked_at": r.linked_at.isoformat() if r.linked_at else None,
            "backfilled": bool(states.get(r.location_name) and states[r.location_name].backfilled_at),
            "last_data_date": (states[r.location_name].last_data_date.isoformat()
                               if r.location_name in states and states[r.location_name].last_data_date else None),
            "error_code": states[r.location_name].error_code if r.location_name in states else None,
        }
        for r in rows
    ]


@router.get("/{client_id}/gbp")
async def get_client_gbp(client_id: int, db: AsyncSession = Depends(get_db),
                         _user: User = Depends(require_module("clients"))):
    await get_client_or_404(client_id, db)
    connected = await db.scalar(select(func.count()).select_from(GbpConnection)
                                .where(GbpConnection.status == "connected"))
    return {"connected_accounts": int(connected or 0), "locations": await _linked(db, client_id),
            "max_locations": gbp_service.MAX_LOCATIONS_PER_CLIENT}


@router.get("/{client_id}/gbp/candidates")
async def gbp_candidates(client_id: int, db: AsyncSession = Depends(get_db),
                         _user: User = Depends(require_module("clients", write=True))):
    """Fichas que ven las cuentas conectadas, para elegir la del cliente."""
    await get_client_or_404(client_id, db)
    if not gbp_service.configured():
        raise HTTPException(status_code=503, detail={"code": "not_configured",
                                                     "message": "Google OAuth no está configurado."})
    seen = await _visible(db)
    linked = set((await db.scalars(select(ClientGbpLocation.location_name)
                                   .where(ClientGbpLocation.client_id == client_id))).all())
    return {"locations": [
        {key: loc.get(key) for key in ("location_name", "title", "address", "website", "account", "google_email")}
        | {"linked": loc["location_name"] in linked}
        for loc in sorted(seen.values(), key=lambda x: ((x.get("title") or "").lower(), x["location_name"]))
    ]}


@router.post("/{client_id}/gbp/locations", status_code=201)
async def link_gbp_location(client_id: int, body: LinkBody, db: AsyncSession = Depends(get_db),
                            user: User = Depends(require_module("clients", write=True))):
    await get_client_or_404(client_id, db)
    count = await db.scalar(select(func.count()).select_from(ClientGbpLocation)
                            .where(ClientGbpLocation.client_id == client_id))
    if (count or 0) >= gbp_service.MAX_LOCATIONS_PER_CLIENT:
        raise HTTPException(status_code=422, detail={
            "code": "too_many", "message": f"Un cliente tiene {gbp_service.MAX_LOCATIONS_PER_CLIENT} fichas como mucho."})
    seen = await _visible(db)
    loc = seen.get(body.location_name)
    if loc is None:
        raise _conflict("not_visible", "Ninguna cuenta conectada ve esa ficha.")
    values = {"title": loc.get("title"), "address": loc.get("address"), "website": loc.get("website")}
    await db.execute(
        pg_insert(ClientGbpLocation)
        .values(client_id=client_id, location_name=body.location_name, linked_by=user.id, **values)
        .on_conflict_do_update(index_elements=[ClientGbpLocation.client_id, ClientGbpLocation.location_name],
                               set_=values)
    )
    await db.commit()
    return {"locations": await _linked(db, client_id)}


@router.delete("/{client_id}/gbp/locations/{location_id}")
async def unlink_gbp_location(client_id: int, location_id: int, db: AsyncSession = Depends(get_db),
                              _user: User = Depends(require_module("clients", write=True))):
    """Desenlaza. Las cifras de la ficha se borran en la siguiente pasada si ningún
    cliente activo la sigue teniendo (retención del job `gbp`)."""
    await get_client_or_404(client_id, db)
    result = await db.execute(delete(ClientGbpLocation).where(
        ClientGbpLocation.client_id == client_id, ClientGbpLocation.location_name == f"locations/{location_id}"))
    if not result.rowcount:
        raise HTTPException(status_code=404, detail="Esa ficha no está enlazada a este cliente")
    await db.commit()
    return {"locations": await _linked(db, client_id)}
