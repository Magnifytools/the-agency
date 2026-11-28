"""Engine v1: enlace de clientes y foto del resumen + alertas (job ``engine_v1``).

- Enlace: ``clients.engine_client_id`` / ``clients.engine_url``. Se escriben con
  ``update()`` (fuera del Deshacer, a propósito: deshacer no puede desenlazar en
  Engine). Quitar el enlace borra la foto y sus alertas (en cascada), así que
  las incidencias ``engine_alert`` se resuelven en la siguiente revisión.
- Foto: ``summary`` + ``alerts`` de Engine para un cliente. Se guarda sólo si
  las DOS respuestas llegan y son válidas, en una transacción; si algo falla, se
  queda la foto anterior intacta (como hacía el job antiguo). Antes de escribir
  se comprueba con ``FOR UPDATE`` que el cliente sigue enlazado al mismo cliente
  de Engine: un desenlace a mitad de la petición gana.
- Alertas: se FUSIONAN, no se sustituyen. Cada alerta recibida se inserta o
  actualiza por su ``id`` (también ``resolved_at``); una alerta guardada que no
  viene en la respuesta se queda como estaba. Una incidencia sólo se cierra
  porque Engine manda ``resolved_at``, nunca por ausencia: el listado se corta en
  200 y una fuente puede venir ``unavailable``/``migration_pending`` (petición
  expresa del lado Engine). Las resueltas hace más de 30 días que ya no vienen se
  borran (Engine deja de mandarlas a los 30 días).

Las incidencias no se abren aquí: las saca la revisión de incidencias
(``services/incident_engine_conditions.py``) de las alertas guardadas.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from backend.db.models import Client, ClientEngineAlert, ClientEngineSnapshot, ClientStatus
from backend.services import engine_integration
from backend.services.engine_integration import AlertBatch, EngineApi, EngineClient, EngineError

logger = logging.getLogger(__name__)

# Lo que enseña la ficha: las alertas abiertas más recientes.
OPEN_ALERTS_IN_VIEW = 5
# Engine devuelve las resueltas "durante al menos 30 días"; luego se borran aquí.
RESOLVED_RETENTION = timedelta(days=30)


class LinkConflict(Exception):
    """Otro cliente de The Agency ya está enlazado a ese cliente de Engine."""

    def __init__(self, client_id: int, client_name: str):
        self.client_id = client_id
        self.client_name = client_name
        super().__init__(client_name)


# ── Enlace ───────────────────────────────────────────────────────────────────

async def linked_elsewhere(db: AsyncSession, engine_client_id: UUID, client_id: int) -> Client | None:
    return (await db.execute(select(Client).where(
        Client.engine_client_id == engine_client_id, Client.id != client_id,
    ))).scalars().first()


async def save_link(db: AsyncSession, client_id: int, engine: EngineClient) -> None:
    """Guarda el enlace (sin commit). Si cambia de cliente de Engine, la foto anterior se va."""
    current = await db.scalar(select(Client.engine_client_id).where(Client.id == client_id).with_for_update())
    if current != engine.engine_client_id:
        await db.execute(delete(ClientEngineSnapshot).where(ClientEngineSnapshot.client_id == client_id))
    await db.execute(update(Client).where(Client.id == client_id).values(
        engine_client_id=engine.engine_client_id, engine_url=engine.engine_url,
    ))


async def clear_link(db: AsyncSession, client_id: int) -> None:
    """Quita el enlace y la foto (sus alertas caen en cascada). Sin commit."""
    await db.execute(delete(ClientEngineSnapshot).where(ClientEngineSnapshot.client_id == client_id))
    await db.execute(update(Client).where(Client.id == client_id).values(engine_client_id=None, engine_url=None))


# ── Foto ─────────────────────────────────────────────────────────────────────

def _alert_row(client_id: int, alert) -> dict:
    return {
        "client_id": client_id, "alert_id": alert.id, "type": alert.type, "severity": alert.severity,
        "title": alert.title, "detail": alert.detail, "url": alert.url, "engine_url": alert.engine_url,
        "urls": list(alert.urls), "detected_at": alert.detected_at, "resolved_at": alert.resolved_at,
    }


async def store_snapshot(
    db: AsyncSession, client_id: int, engine_client_id: UUID, summary: dict, batch: AlertBatch,
    *, now: datetime | None = None,
) -> bool:
    """Sustituye la foto, fusiona sus alertas en la transacción de ``db`` y hace commit.

    False (sin tocar nada) si el cliente ya no está enlazado a ``engine_client_id``.
    """
    now = now or datetime.now(UTC)
    locked = await db.scalar(select(Client.id).where(
        Client.id == client_id, Client.engine_client_id == engine_client_id,
    ).with_for_update())
    if locked is None:
        await db.rollback()
        return False
    rows = [{**_alert_row(client_id, alert), "last_seen_at": now} for alert in batch.alerts]
    sources = dict(batch.sources)
    if batch.truncated or any(state != "ok" for state in sources.values()):
        logger.info("Engine v1 partial alerts client_id=%s truncated=%s sources=%s", client_id, batch.truncated, sources)
    values = {"engine_client_id": engine_client_id, "summary": summary, "alert_sources": sources, "fetched_at": now}
    await db.execute(pg_insert(ClientEngineSnapshot).values(client_id=client_id, open_alerts=0, **values)
                     .on_conflict_do_update(index_elements=[ClientEngineSnapshot.client_id], set_=values))
    if rows:
        insert = pg_insert(ClientEngineAlert).values(rows)
        await db.execute(insert.on_conflict_do_update(
            index_elements=[ClientEngineAlert.client_id, ClientEngineAlert.alert_id],
            set_={key: insert.excluded[key] for key in rows[0] if key not in ("client_id", "alert_id")},
        ))
    await db.execute(delete(ClientEngineAlert).where(
        ClientEngineAlert.client_id == client_id,
        ClientEngineAlert.resolved_at < now - RESOLVED_RETENTION,
        ClientEngineAlert.last_seen_at < now,
    ))
    open_alerts = await db.scalar(select(func.count()).select_from(ClientEngineAlert).where(
        ClientEngineAlert.client_id == client_id, ClientEngineAlert.resolved_at.is_(None),
    ))
    await db.execute(update(ClientEngineSnapshot).where(ClientEngineSnapshot.client_id == client_id)
                     .values(open_alerts=open_alerts))
    await db.commit()
    return True


async def fetch(api: EngineApi, engine_client_id: UUID) -> tuple[dict, AlertBatch]:
    """Resumen y alertas, las dos válidas o ``EngineError`` (no se guarda media foto)."""
    return await api.summary(engine_client_id), await api.alerts(engine_client_id)


async def refresh(db: AsyncSession, api: EngineApi, client_id: int, engine_client_id: UUID) -> bool:
    """Pide la foto a Engine y la guarda con ``db`` (commit). EngineError si Engine falla."""
    summary, batch = await fetch(api, engine_client_id)
    return await store_snapshot(db, client_id, engine_client_id, summary, batch)


@dataclass
class SyncResult:
    status: str  # "skipped" (sin configurar) | "unavailable" (Engine no listo) | "ok"
    synced: int = 0
    failed: int = 0


async def sync_all(session_factory) -> SyncResult:
    """Una pasada del job: clientes activos enlazados, uno a uno (un fallo no para al resto)."""
    if not engine_integration.is_configured():
        logger.warning("Engine v1 sync skipped: ENGINE_INTEGRATION_URL or ENGINE_INTEGRATION_KEY not configured")
        return SyncResult("skipped")
    async with session_factory() as db:
        links = (await db.execute(select(Client.id, Client.engine_client_id).where(
            Client.engine_client_id.is_not(None), Client.status == ClientStatus.active,
        ).order_by(Client.id))).all()
    result = SyncResult("ok")
    if not links:
        return result
    async with engine_integration.open_api() as api:
        for client_id, engine_client_id in links:
            try:
                async with session_factory() as db:
                    if await refresh(db, api, client_id, engine_client_id):
                        result.synced += 1
            except EngineError as exc:
                if exc.code in engine_integration.INTEGRATION_UNAVAILABLE:
                    # Engine aún no está listo (p. ej. migración pendiente): se salta
                    # la pasada con aviso, como sin configurar; no es un fallo.
                    logger.warning("Engine v1 sync skipped: Engine integration unavailable (%s)", exc.code)
                    result.status = "unavailable"
                    return result
                result.failed += 1
                logger.warning("Engine v1 sync failed client_id=%s code=%s", client_id, exc.code)
            except Exception as exc:  # noqa: BLE001 — un cliente no tumba la pasada
                result.failed += 1
                logger.error("Engine v1 sync error client_id=%s type=%s", client_id, type(exc).__name__)
    return result


# ── Vista para la ficha ──────────────────────────────────────────────────────

async def client_view(db: AsyncSession, client: Client) -> dict:
    """Lo que pinta la tarjeta «SEO · Engine» y el selector de Ajustes."""
    view = {
        "configured": engine_integration.is_configured(),
        "linked": client.engine_client_id is not None,
        "engine_client_id": str(client.engine_client_id) if client.engine_client_id else None,
        "engine_url": client.engine_url,
        "snapshot": None,
    }
    if client.engine_client_id is None:
        return view
    snapshot = await db.scalar(select(ClientEngineSnapshot).where(
        ClientEngineSnapshot.client_id == client.id,
        ClientEngineSnapshot.engine_client_id == client.engine_client_id,
    ))
    if snapshot is None:
        return view
    alerts = (await db.execute(select(ClientEngineAlert).where(
        ClientEngineAlert.client_id == client.id, ClientEngineAlert.resolved_at.is_(None),
    ).order_by(ClientEngineAlert.detected_at.desc(), ClientEngineAlert.alert_id).limit(OPEN_ALERTS_IN_VIEW))).scalars().all()
    view["snapshot"] = {
        "fetched_at": snapshot.fetched_at.isoformat(),
        "open_alerts": snapshot.open_alerts,
        # Fuentes de alertas que Engine no pudo leer en la última pasada.
        "alert_sources_unavailable": sorted(k for k, v in (snapshot.alert_sources or {}).items() if v != "ok"),
        "summary": snapshot.summary,
        "alerts": [{
            "id": a.alert_id, "type": a.type, "severity": a.severity, "title": a.title, "detail": a.detail,
            "url": a.url, "engine_url": a.engine_url, "detected_at": a.detected_at.isoformat(),
        } for a in alerts],
    }
    return view
