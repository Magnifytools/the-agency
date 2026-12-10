"""Background async loops launched at startup.

Each operation performs one cycle. ``start_background_tasks`` wraps enabled
operations in the durable singleton coordinator and the lifespan cancels those
loops on shutdown.
"""
import asyncio
import logging

from backend.config import settings
from backend.services.temporal import business_today, business_zone, utc_now_naive

BUSINESS_TZ = business_zone()


def _log_task_error(t: asyncio.Task) -> None:
    if not t.cancelled() and (exc := t.exception()):
        logging.error("Background task %s failed: %s", t.get_name(), exc)


# ── Holded sync ──────────────────────────────────────────────

async def _holded_sync_once():
    """Run one daily pass over Holded contacts, invoices and expenses."""
    from backend.api.routes.holded import sync_contacts, sync_invoices, sync_expenses
    from backend.db.database import async_session

    from backend.services.job_runtime import JobFailure

    logging.info("Holded auto-sync starting...")
    failures = 0
    for fn in (sync_contacts, sync_invoices, sync_expenses):
        try:
            # A failed stage must not poison the next stage's transaction.
            async with async_session() as session:
                await fn(session=session, user=None)
        except Exception as exc:
            failures += 1
            logging.error("Holded auto-sync %s error: %s", fn.__name__, type(exc).__name__)
    if failures:
        raise JobFailure("partial_failure")
    logging.info("Holded auto-sync complete.")


# ── Recurring task generation ────────────────────────────────

async def _generate_recurring_instances():
    """Create task instances from recurring templates for today."""
    from backend.db.database import async_session
    from backend.services.recurrence import generate_recurring_instances

    async with async_session() as session:
        created = await generate_recurring_instances(session)
        if created:
            logging.info("Generated %d recurring task instance(s) for %s", created, business_today())


async def _reset_advanced_tasks():
    """Devolver a "En curso" las tareas marcadas como "Avanzada" días anteriores.

    "Avanzada" significa "hoy he avanzado en esto, mañana sigo": cierra la tarea
    en el informe diario de hoy pero no la da por terminada. La barrida se hace
    por ``advanced_at < today`` en vez de "todo lo que esté advanced", de modo
    que si el proceso estuvo caído a medianoche la siguiente ejecución (incluido
    el arranque) recupera el retraso sin dejar tareas congeladas en Avanzada.
    """
    from sqlalchemy import select, update
    from backend.db.database import async_session
    from backend.db.models import Task, TaskStatus

    today = business_today()

    async with async_session() as session:
        eligible = (
            Task.retired_at.is_(None),
            Task.status == TaskStatus.advanced,
            (Task.advanced_at.is_(None)) | (Task.advanced_at < today),
        )
        # Use the same ordering as bulk edits, Undo and incident reconciliation.
        # PostgreSQL rechecks eligibility after waiting for a concurrent writer.
        ids = list(
            (
                await session.execute(
                    select(Task.id).where(*eligible).order_by(Task.id).with_for_update()
                )
            ).scalars()
        )
        if not ids:
            return
        result = await session.execute(
            update(Task)
            .where(Task.id.in_(ids), *eligible)
            .values(status=TaskStatus.in_progress, advanced_at=None)
        )
        if result.rowcount:
            await session.commit()
            logging.info(
                "Reset %d 'Avanzada' task(s) back to 'En curso'.", result.rowcount
            )


async def _start_planned_tasks():
    """Pasar a "En curso" las tareas pendientes cuya fecha planificada ya llegó.

    Pendiente es el backlog sin fecha (criterio de Nacho, 18 nov 2026): el día
    de su Planificada la tarea arranca y sigue En curso hasta que cambie de
    situación. Las escrituras ya lo aplican al poner la fecha
    (``task_lifecycle.apply_planned_start``); esto cubre el paso del día. UPDATE
    masivo sin actor: no entra en el Deshacer de nadie, como las avanzadas.
    """
    from sqlalchemy import select, update
    from backend.db.database import async_session
    from backend.db.models import Task, TaskStatus

    today = business_today()

    async with async_session() as session:
        eligible = (
            Task.retired_at.is_(None),
            Task.status.in_((TaskStatus.pending, TaskStatus.backlog)),
            Task.is_recurring.is_(False),
            Task.scheduled_date <= today,
        )
        # Mismo orden de bloqueo que la barrida de avanzadas y el cambio en bloque.
        ids = list(
            (
                await session.execute(
                    select(Task.id).where(*eligible).order_by(Task.id).with_for_update()
                )
            ).scalars()
        )
        if not ids:
            return
        result = await session.execute(
            update(Task)
            .where(Task.id.in_(ids), *eligible)
            .values(status=TaskStatus.in_progress)
        )
        if result.rowcount:
            await session.commit()
            logging.info(
                "Started %d planned task(s): 'Pendiente' -> 'En curso'.", result.rowcount
            )


async def _daily_task_status_rollover():
    """La pasada de las 00:01: primero las avanzadas, después las del día."""
    await _reset_advanced_tasks()
    await _start_planned_tasks()


def _is_qa_user(user) -> bool:
    """Return True for test/QA users that should never get notifications."""
    _name_lower = (user.full_name or "").lower()
    _short_lower = (user.short_name or "").lower()
    _email_lower = (user.email or "").lower()
    return (
        "example.com" in _email_lower
        or _email_lower.startswith("test@")
        or _email_lower.startswith("qa-")
        or _email_lower.startswith("qa_")
        or _name_lower.startswith("qa ")
        or _name_lower.startswith("qa_")
        or _short_lower.startswith("qa ")
        or _short_lower.startswith("qa_")
        or "audit" in _name_lower
        or "test" in _name_lower
    )


# ── Google Calendar sync + meeting alerts ───────────────────

async def _sync_calendars_once():
    """Run one isolated pass over every connected calendar."""
    from sqlalchemy import select
    from backend.db.database import async_session
    from backend.db.models import User
    from backend.api.routes.google_calendar import sync_user_events
    from backend.services.job_runtime import JobFailure

    failures = 0
    try:
        async with async_session() as db:
            user_ids = (await db.scalars(select(User.id).where(
                User.is_active.is_(True),
                User.google_calendar_connected.is_(True),
                User.google_refresh_token.isnot(None),
            ))).all()
    except Exception as exc:
        raise JobFailure("execution_failed") from exc
    for user_id in user_ids:
        try:
            async with async_session() as db:
                user = await db.get(User, user_id)
                if user is None or _is_qa_user(user):
                    continue
                count = await sync_user_events(db, user)
                if count:
                    logging.debug("Calendar sync: %d events for user %s", count, user_id)
        except Exception as exc:
            failures += 1
            logging.warning("Calendar sync failed for user %s: %s", user_id, type(exc).__name__)
    if failures:
        raise JobFailure("partial_failure")


async def _gsc_sync_once():
    from backend.db.database import async_session
    from backend.services.gsc_service import sync_all
    from backend.services.job_runtime import JobFailure

    result = await sync_all(async_session)
    if result["status"] == "reconnect_required":
        raise JobFailure("reconnect_required")
    if result["failed"]:
        raise JobFailure("partial_failure")


async def _gsc_detail_sync_once():
    from backend.db.database import async_session
    from backend.services.gsc_detail_service import sync_all_detail
    from backend.services.job_runtime import JobFailure

    result = await sync_all_detail(async_session)
    if result["status"] == "reconnect_required":
        raise JobFailure("reconnect_required")
    if result["failed"]:
        raise JobFailure("partial_failure")


async def _gbp_sync_once():
    """Fichas de Google Business enlazadas a clientes activos (services/gbp_service.py)."""
    from backend.db.database import async_session
    from backend.services.gbp_service import sync_all
    from backend.services.job_runtime import JobFailure

    result = await sync_all(async_session)
    if result["status"] == "reconnect_required":
        raise JobFailure("reconnect_required")
    if result["failed"]:
        raise JobFailure("partial_failure")


async def _ga4_sync_once():
    from backend.db.database import async_session
    from backend.services.ga4_service import sync_all
    from backend.services.job_runtime import JobFailure

    result = await sync_all(async_session)
    if result["failed"] or result.get("leads_failed"):
        raise JobFailure("partial_failure")


async def _uptime_once():
    """Una pasada del monitor de caídas (ver backend/services/web/uptime.py)."""
    from backend.db.database import async_session
    from backend.services.job_runtime import JobFailure
    from backend.services.web.uptime import run_cycle

    result = await run_cycle(async_session)
    # Canario caído o fallos de red correlacionados: el problema es nuestro y
    # no se ha avisado de nada; que lo vea el estado del job.
    if result.canary_failed or result.network_issue:
        raise JobFailure("provider_unavailable")
    if result.failed:
        raise JobFailure("partial_failure")


async def _web_sweep_once():
    """Una pasada de la vigilancia de cambios (ver backend/services/web/sweep.py)."""
    from backend.db.database import async_session
    from backend.services.job_runtime import JobFailure
    from backend.services.web.sweep import run_cycle

    result = await run_cycle(async_session)
    if result.failed:
        raise JobFailure("partial_failure")


async def _web_health_once():
    """Pasada diaria de dominio, certificado, robots.txt y sitemap (services/web/health.py)."""
    from backend.db.database import async_session
    from backend.services.job_runtime import JobFailure
    from backend.services.web.health import run_cycle

    result = await run_cycle(async_session)
    # Sin el registro de la IANA no hay fechas de dominio: lo ve el estado del job.
    if result.bootstrap_failed:
        raise JobFailure("provider_unavailable")


async def _publish_checks_once():
    """Revisión tras publicar de las tareas completadas (services/web/publish_check.py)."""
    from backend.db.database import async_session
    from backend.services.job_runtime import JobFailure
    from backend.services.web.publish_check import run_cycle

    result = await run_cycle(async_session)
    if result.failed:
        raise JobFailure("partial_failure")


async def _calendar_blocks_once():
    """Bloques de trabajo ↔ Google Calendar (services/calendar_blocks_sync.py)."""
    from backend.db.database import async_session
    from backend.services.calendar_blocks_sync import sync_all
    from backend.services.job_runtime import JobFailure

    result = await sync_all(async_session)
    if result["failed"]:
        raise JobFailure("partial_failure")


async def _engine_v1_once():
    """Resumen y alertas de Engine de los clientes enlazados (services/engine_sync.py)."""
    from backend.db.database import async_session
    from backend.services.engine_sync import sync_all
    from backend.services.job_runtime import JobFailure

    result = await sync_all(async_session)
    # Sin configurar no es un fallo: el catálogo ya lo pone en pausa y aquí se salta.
    if result.failed and not result.synced:
        raise JobFailure("provider_unavailable")
    if result.failed:
        raise JobFailure("partial_failure")


async def _monthly_drafts_once():
    """Borradores automáticos del informe mensual (services/monthly_drafts.py)."""
    from backend.db.database import async_session
    from backend.services.job_runtime import JobFailure
    from backend.services.monthly_drafts import run

    async with async_session() as session:
        result = await run(session)
    if result.generated or result.failed:
        logging.info("Monthly drafts: %d generated, %d skipped, %d failed",
                     len(result.generated), len(result.skipped), len(result.failed))
    if result.status in ("provider_unavailable", "partial_failure"):
        raise JobFailure(result.status)


# ── Retention cleanup ───────────────────────────────────────

async def _retention_cleanup_once():
    """Prune append-only logging tables to keep the DB small.

    Runs once shortly after startup and then every 24h. Logs and
    audit-style rows older than 90 days are deleted; notifications
    that have already been read get a 30-day window. Eventos importados de
    Google Calendar: se borran 30 días después de terminar (política de
    privacidad); los manuales no se tocan. Sondeos del monitor de caídas: 30
    días (las caídas se conservan). Barridos de la vigilancia de cambios: 180
    días (los cambios y sus capturas se conservan, con ``run_id`` a NULL).
    """
    from datetime import UTC, datetime, timedelta
    from sqlalchemy import delete
    from backend.db.database import async_session
    from backend.db.models import AuditLog, ChangeLog, SyncLog, HoldedSyncLog, Notification, WebUptimeProbe
    from backend.services.google_calendar_service import purge_past_google_events
    from backend.services.web.sweep import purge_old_runs

    now = utc_now_naive()
    cutoff_90d = now - timedelta(days=90)
    cutoff_30d = now - timedelta(days=30)
    now_aware = datetime.now(UTC)

    async with async_session() as db:
        total = 0
        # Tables with created_at via TimestampMixin
        for model in (AuditLog, ChangeLog, SyncLog):
            r = await db.execute(delete(model).where(model.created_at < cutoff_90d))
            total += r.rowcount or 0
        # HoldedSyncLog doesn't use TimestampMixin; key off started_at
        r = await db.execute(
            delete(HoldedSyncLog).where(HoldedSyncLog.started_at < cutoff_90d)
        )
        total += r.rowcount or 0
        # Notifications already read: shorter 30-day window
        r = await db.execute(
            delete(Notification).where(
                Notification.is_read.is_(True),
                Notification.created_at < cutoff_30d,
                Notification.dedupe_key.is_(None),
            )
        )
        total += r.rowcount or 0
        r = await db.execute(delete(WebUptimeProbe).where(WebUptimeProbe.checked_at < now_aware - timedelta(days=30)))
        total += r.rowcount or 0
        total += await purge_old_runs(db, now=now_aware, days=180)
        google_events = await purge_past_google_events(db)
        await db.commit()
        logging.info(
            "Retention sweep: deleted %d rows (logs >90d, read notifications >30d, uptime probes >30d, "
            "web sweep runs >180d) "
            "and %d imported Google events ended >30d ago",
            total, google_events,
        )


# ── Coordinated runtime ──────────────────────────────────────

async def _due_tomorrow_once():
    from backend.db.database import async_session
    from backend.services.task_notifications import notify_due_tomorrow

    async with async_session() as session:
        created = await notify_due_tomorrow(session)
        await session.commit()
    if created:
        logging.info("Due-tomorrow notices created: %d", created)


async def _extension_release_once():
    from backend.db.database import async_session
    from backend.services.extension_release import notify_release

    async with async_session() as session:
        created = await notify_release(session)
        await session.commit()
    if created:
        logging.info("Extension release notices created: %d", created)


async def _incident_once():
    from backend.db.database import async_session
    from backend.services.incidents import reconcile_all
    from backend.services.job_runtime import JobFailure

    result = await reconcile_all(async_session)
    if result["failed"]:
        raise JobFailure("partial_failure")


async def _scheduled_communications_once():
    from backend.db.database import async_session
    from backend.services.scheduled_communications import run_scheduler_once

    await run_scheduler_once(async_session, raise_on_error=True)


async def _inbox_classification_once():
    from backend.services.inbox_processing import run_inbox_classification_once
    from backend.services.job_runtime import JobFailure

    if await run_inbox_classification_once():
        raise JobFailure("partial_failure")


async def _coordinated_job_loop(definition, operation):
    """Poll durable due state; ``operation`` performs exactly one job cycle."""
    from backend.db.database import engine
    from backend.services.job_runtime import run_job

    while True:
        try:
            await run_job(engine, definition.spec, operation)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            # run_job already persisted a sanitized failure code.
            logging.error(
                "Background job %s failed (%s)",
                definition.spec.key,
                type(exc).__name__,
            )
        await asyncio.sleep(min(60, definition.spec.interval_seconds))


# ── Public API ───────────────────────────────────────────────

def start_background_tasks() -> list[asyncio.Task]:
    """Create coordinated background tasks for enabled catalog entries."""
    from backend.services.job_catalog import job_definitions

    tasks: list[asyncio.Task] = []
    definitions = {item.spec.key: item for item in job_definitions()}
    operations = {
        "incidents": ("operational-incidents", _incident_once),
        "holded": ("holded-sync", _holded_sync_once),
        "advanced_reset": ("advanced-reset", _daily_task_status_rollover),
        "recurrence": ("recurring-reconcile", _generate_recurring_instances),
        "scheduled_communications": (
            "scheduled-communications", _scheduled_communications_once,
        ),
        "calendar": ("calendar-sync", _sync_calendars_once),
        "retention": ("retention-cleanup", _retention_cleanup_once),
        "inbox_classification": ("inbox-classification", _inbox_classification_once),
        "gsc": ("gsc-sync", _gsc_sync_once),
        "gsc_detail": ("gsc-detail-sync", _gsc_detail_sync_once),
        "ga4": ("ga4-sync", _ga4_sync_once),
        "uptime": ("web-uptime", _uptime_once),
        "web_sweep": ("web-sweep", _web_sweep_once),
        "web_health": ("web-health", _web_health_once),
        "publish_checks": ("publish-checks", _publish_checks_once),
        "due_tomorrow": ("due-tomorrow", _due_tomorrow_once),
        "extension_release": ("extension-release", _extension_release_once),
        "calendar_blocks": ("calendar-blocks", _calendar_blocks_once),
        "engine_v1": ("engine-v1-sync", _engine_v1_once),
        "monthly_drafts": ("monthly-drafts", _monthly_drafts_once),
        "gbp": ("gbp-sync", _gbp_sync_once),
    }

    for key, (task_name, operation) in operations.items():
        definition = definitions[key]
        if not definition.enabled:
            continue
        task = asyncio.create_task(
            _coordinated_job_loop(definition, operation), name=task_name,
        )
        task.add_done_callback(_log_task_error)
        tasks.append(task)

    if settings.DELIVERY_WORKER_ENABLED:
        from backend.services.deliveries import delivery_loop

        task = asyncio.create_task(delivery_loop(), name="manual-deliveries")
        task.add_done_callback(_log_task_error)
        tasks.append(task)

    return tasks
