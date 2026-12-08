"""Borradores automáticos del informe mensual (borrador + revisión).

A partir del día `MONTHLY_DRAFTS_DAY` de cada mes (3 por defecto: GA4 da el mes
por cerrado unos días después), prepara el resumen del mes anterior de cada
cliente con el informe mensual encendido que aún no tiene ninguna versión, por
el MISMO camino que «Preparar» en «Para entregar» (`generate_locked_digest`):
mismas reglas de política, responsable, periodo y «ya existe». Quien figura como
autor es el responsable de la política. Queda como borrador sin entregar y avisa
en la campana al responsable para que lo revise; nunca sale de la app sola.

Elegibles = los de `preview_items` (la fila mensual de «Para entregar» con
`eligible`): fuera los saltados, los que ya tienen versión y los que cubre el
informe SEO local. Un fallo de un cliente no para a los demás; se reintenta en la
pasada siguiente (sigue siendo elegible). Como mucho `MAX_PER_RUN` por pasada.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import noload

from backend.config import settings
from backend.db.models import Client, ClientReportPolicy, ClientStatus, DigestTone, Notification, WeeklyDigest
from backend.services.digest_collector import collect_digest_data
from backend.services.digest_generation import DigestGenerationRejected, generate_locked_digest
from backend.services.digest_generator import generate_digest_content
from backend.services.digest_periods import format_month
from backend.services.notification_service import DIGEST_GENERATED
from backend.services.report_policy import preview_items
from backend.services.temporal import business_today

logger = logging.getLogger(__name__)

MAX_PER_RUN = 10


@dataclass
class DraftRun:
    status: str = "ok"
    generated: list[int] = field(default_factory=list)
    skipped: dict[int, str] = field(default_factory=dict)
    failed: list[int] = field(default_factory=list)


def generation_key(client_id: int, period_start: date) -> str:
    """Una por cliente y mes: reintentar la pasada nunca crea dos borradores."""
    return f"auto-monthly:{client_id}:{period_start.isoformat()}"


async def _tone(db, client_id: int) -> DigestTone:
    """El tono del último resumen del cliente (el que el equipo eligió); si no hay, cercano."""
    tone = await db.scalar(
        select(WeeklyDigest.tone).where(WeeklyDigest.client_id == client_id)
        .order_by(WeeklyDigest.created_at.desc(), WeeklyDigest.id.desc()).limit(1)
    )
    return tone or DigestTone.cercano


async def _notify(db, *, user_id: int, digest_id: int, client_name: str, period_start: date) -> None:
    month = format_month(period_start)
    await db.execute(
        pg_insert(Notification).values(
            user_id=user_id, type=DIGEST_GENERATED,
            title=f"Borrador del informe de {month}: {client_name}"[:255],
            message="Preparado automáticamente. Revísalo y márcalo como entregado cuando lo envíes.",
            link_url=f"/digests/{digest_id}/edit", entity_type="digest", entity_id=digest_id,
            dedupe_key=f"{DIGEST_GENERATED}:digest:{digest_id}",
        ).on_conflict_do_nothing(index_elements=["user_id", "dedupe_key"])
    )


async def run(db, *, today: date | None = None, collector=collect_digest_data,
              generator=generate_digest_content) -> DraftRun:
    today = today or business_today()
    result = DraftRun()
    if today.day < settings.MONTHLY_DRAFTS_DAY:
        result.status = "waiting"
        return result
    rows = (await db.execute(
        select(Client, ClientReportPolicy)
        .join(ClientReportPolicy, ClientReportPolicy.client_id == Client.id)
        .where(ClientReportPolicy.monthly_enabled.is_(True), Client.status == ClientStatus.active,
               Client.is_internal.is_(False))
        .options(noload(Client.projects), noload(Client.tasks))
        .order_by(Client.name, Client.id)
    )).all()
    items = [item for item in await preview_items(db, rows) if item.cadence == "monthly" and item.eligible]
    names = {client.id: client.name for client, _ in rows}
    await db.rollback()  # cada cliente, en su propia transacción
    for item in items[:MAX_PER_RUN]:
        try:
            digest = await generate_locked_digest(
                db,
                actor_id=item.responsible_user_id,
                client_id=item.client_id,
                period_start=item.period_start,
                period_end=item.period_end,
                tone=await _tone(db, item.client_id),
                generation_key=generation_key(item.client_id, item.period_start),
                expected_revision=item.policy_revision,
                require_enabled=True,
                reject_existing=True,
                collector=collector,
                generator=generator,
            )
            await _notify(db, user_id=item.responsible_user_id, digest_id=digest.id,
                          client_name=names.get(item.client_id, ""), period_start=item.period_start)
            digest_id = digest.id
            await db.commit()
            result.generated.append(digest_id)
        except DigestGenerationRejected as exc:
            await db.rollback()
            result.skipped[item.client_id] = exc.reason
        except Exception as exc:  # noqa: BLE001 — un cliente no para a los demás
            await db.rollback()
            logger.error("Monthly draft failed for client_id=%s type=%s", item.client_id, type(exc).__name__)
            result.failed.append(item.client_id)
    if result.failed and not result.generated:
        result.status = "provider_unavailable"
    elif result.failed:
        result.status = "partial_failure"
    return result
