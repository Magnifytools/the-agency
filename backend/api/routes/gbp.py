"""Google Business Profile: conectar cuentas, ver la importación y desconectar.

Conectar y desconectar es de admins (como Search Console). La vuelta de Google
llega al mismo `/api/gsc/callback` (un solo redirect autorizado en Google Cloud):
el state lleva el propósito `gbp` firmado y `gsc.py` lo pasa a `handle_callback`.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import time

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api.deps import require_admin, require_module
from backend.config import settings
from backend.db import database
from backend.db.database import get_db
from backend.db.models import (
    Client, ClientGbpLocation, ClientStatus, GbpConnection, GbpLocationSync, GscConnection, User,
)
from backend.services import gbp_service
from backend.services.google_oauth import plain_refresh_token, revoke_token
from backend.services.job_catalog import job_definitions
from backend.services.job_runtime import JOB_LOCK_NAMESPACE

router = APIRouter(prefix="/api/gbp", tags=["google-business"])
logger = logging.getLogger(__name__)

STATE_PURPOSE = "gbp"


def sign_state(user_id: int) -> str:
    msg = f"{STATE_PURPOSE}:{user_id}:{int(time.time())}"
    sig = hmac.new(settings.SECRET_KEY.encode(), msg.encode(), hashlib.sha256).hexdigest()[:32]
    return base64.urlsafe_b64encode(f"{msg}:{sig}".encode()).decode()


def is_gbp_state(state: str) -> bool:
    """Sólo mira el propósito (sin validar): `verify_state` es quien decide."""
    try:
        return base64.urlsafe_b64decode(state.encode()).decode().split(":", 1)[0] == STATE_PURPOSE
    except Exception:  # noqa: BLE001
        return False


def verify_state(state: str, max_age: int = 600) -> int:
    purpose, user_id_s, ts_s, sig = base64.urlsafe_b64decode(state.encode()).decode().split(":")
    expected = hmac.new(
        settings.SECRET_KEY.encode(), f"{purpose}:{user_id_s}:{ts_s}".encode(), hashlib.sha256
    ).hexdigest()[:32]
    if purpose != STATE_PURPOSE or not hmac.compare_digest(sig, expected):
        raise ValueError("bad signature")
    if time.time() - int(ts_s) > max_age:
        raise ValueError("expired")
    return int(user_id_s)


async def handle_callback(db: AsyncSession, *, code: str | None, state: str, error: str | None):
    try:
        user_id = verify_state(state)
    except Exception:  # noqa: BLE001 — cualquier state roto es inválido
        return RedirectResponse(url="/settings?gbp=error&reason=invalid_state")
    if error == "access_denied":
        return RedirectResponse(url="/settings?gbp=cancelled")
    if error or not code:
        return RedirectResponse(url="/settings?gbp=error")
    user = await db.get(User, user_id)
    if user is None or not user.is_active or user.role.value != "admin":
        return RedirectResponse(url="/settings?gbp=error")
    try:
        refresh_token, email = await gbp_service.exchange_code(code)
    except ValueError as exc:
        reason = str(exc) if str(exc) in ("no_refresh_token", "scope_denied") else None
        return RedirectResponse(url=f"/settings?gbp=error{f'&reason={reason}' if reason else ''}")
    await gbp_service.save_connection(db, refresh_token=refresh_token, email=email, user_id=user_id)
    await db.commit()
    logger.info("Google Business conectado por user_id=%s", user_id)
    return RedirectResponse(url="/settings?gbp=connected")


def _require_configured() -> None:
    if not gbp_service.configured():
        raise HTTPException(status_code=503, detail="Google OAuth no está configurado")


@router.get("/status")
async def gbp_status(db: AsyncSession = Depends(get_db), _: User = Depends(require_module("clients"))):
    """Cuentas conectadas y estado de la importación de cada ficha enlazada a un cliente activo."""
    connections = list((await db.scalars(select(GbpConnection).order_by(GbpConnection.id))).all())
    users = dict((await db.execute(select(User.id, User.full_name).where(
        User.id.in_([c.connected_by for c in connections if c.connected_by])
    ))).all()) if connections else {}
    emails = {c.id: c.google_email for c in connections}
    rows = (await db.execute(
        select(ClientGbpLocation.location_name, ClientGbpLocation.title, Client.id, Client.name)
        .join(Client, Client.id == ClientGbpLocation.client_id)
        .where(Client.status == ClientStatus.active)
        .order_by(Client.name, ClientGbpLocation.title)
    )).all()
    by_location: dict[str, dict] = {}
    for location, title, client_id, client_name in rows:
        entry = by_location.setdefault(location, {"location_name": location, "title": title, "clients": []})
        entry["clients"].append({"id": client_id, "name": client_name})
    states = {s.location_name: s for s in (await db.scalars(
        select(GbpLocationSync).where(GbpLocationSync.location_name.in_(list(by_location)))
    )).all()} if by_location else {}
    return {
        "configured": gbp_service.configured(),
        "connections": [
            {"id": c.id, "status": c.status, "google_email": c.google_email,
             "connected_by": users.get(c.connected_by), "connected_at": c.connected_at}
            for c in connections
        ],
        "locations": [
            {
                **entry,
                "backfilled": bool(states.get(name) and states[name].backfilled_at),
                "last_data_date": states[name].last_data_date if name in states else None,
                "last_synced_at": states[name].last_synced_at if name in states else None,
                "error_code": states[name].error_code if name in states else None,
                "google_email": emails.get(states[name].connection_id) if name in states else None,
            }
            for name, entry in by_location.items()
        ],
    }


@router.get("/auth-url")
async def gbp_auth_url(current_user: User = Depends(require_admin)):
    _require_configured()
    return {"url": gbp_service.get_auth_url(sign_state(current_user.id))}


class DisconnectRequest(BaseModel):
    # Borrar también las cifras de las fichas que se importaban con esta cuenta.
    purge_data: bool = False


@router.post("/connections/{connection_id}/disconnect")
async def gbp_disconnect(
    connection_id: int,
    body: DisconnectRequest | None = None,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_admin),
):
    """Quita una cuenta: borra su token y lo revoca en Google, salvo que la misma
    cuenta siga conectada a Search Console (Google revoca el permiso ENTERO de la
    cuenta para la app y se caería también Search Console)."""
    connection = await db.get(GbpConnection, connection_id)
    if connection is None:
        raise HTTPException(status_code=404, detail="Cuenta no encontrada")
    token = plain_refresh_token(connection.refresh_token)
    shared = bool(connection.google_email) and await db.scalar(
        select(GscConnection.id).where(GscConnection.google_email == connection.google_email).limit(1)
    ) is not None
    purged = await gbp_service.purge_connection_data(db, connection_id) if body and body.purge_data else None
    await db.delete(connection)
    await db.commit()
    gbp_service.clear_locations_cache()
    revoked = False if shared else await revoke_token(token)
    if not revoked and not shared:
        logger.warning("Cuenta de Google Business %s borrada sin confirmación de revocación en Google", connection_id)
    return {"status": "disconnected", "google_revoked": revoked,
            "revoke_skipped": "shared_with_search_console" if shared else None, "purged": purged}


@router.post("/sync")
async def gbp_sync(db: AsyncSession = Depends(get_db), _: User = Depends(require_admin)):
    """Importa ahora en vez de esperar a la pasada diaria (mismo lock que el job, 409 si ya corre)."""
    _require_configured()
    spec = next(d.spec for d in job_definitions() if d.spec.key == "gbp")
    acquired = await db.scalar(text("SELECT pg_try_advisory_xact_lock(:namespace, :lock_id)"),
                               {"namespace": JOB_LOCK_NAMESPACE, "lock_id": spec.lock_id})
    if not acquired:
        await db.rollback()
        raise HTTPException(status_code=409, detail="Ya hay una importación de Google Business en marcha")
    try:
        return await gbp_service.sync_all(database.async_session)
    finally:
        await db.rollback()  # suelta el lock
