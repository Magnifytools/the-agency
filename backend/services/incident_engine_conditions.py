"""Alertas de Engine → incidencias ``engine_alert`` (integración v1).

Salen de las alertas de la última foto guardada (``client_engine_alerts``, la
escribe el job ``engine_v1``): una incidencia por alerta ABIERTA (sin
``resolved_at``) de un cliente activo y externo que sigue enlazado al mismo
cliente de Engine de la foto.

- **Deduplicada por el ``id`` de Engine**: clave
  ``engine_alert:client:{client_id}:{alert_id}``. Repetir el job no duplica.
- **Se resuelve sola** cuando Engine la devuelve con ``resolved_at``, al
  desenlazar el cliente o al pasarlo a Antiguo. NUNCA porque deje de venir en una
  respuesta (el listado se corta en 200 y una fuente puede venir
  ``unavailable``): ``engine_sync`` fusiona las alertas y conserva las que faltan.
- **Huella** = clave + ``detected_at`` + severidad: un descarte vale mientras dure
  ESA alerta; si Engine la vuelve a detectar o sube de severidad, vuelve a avisar.
- **Severidad**: ``high`` → crítica; cualquier otra (``medium``…) → aviso.
- **Destinatarios**: como la caída de tráfico SEO: admins y responsables de
  proyectos activos/planificados del cliente, con lectura de ``clients``.
"""
from __future__ import annotations

import hashlib
from datetime import datetime

from sqlalchemy import and_, exists, false, func, literal, or_, select

from backend.core.modules import is_enabled
from backend.db.models import (
    Client, ClientEngineAlert, ClientEngineSnapshot, ClientStatus, Notification, Project, ProjectStatus, User,
    UserRole,
)
from backend.services.incident_conditions import Condition, module_permission
from backend.services.temporal import business_zone

ENGINE_ALERT = "engine_alert"
ENGINE_CONDITIONS = (ENGINE_ALERT,)

_OWNED_PROJECT_STATUSES = (ProjectStatus.active, ProjectStatus.planning)


def alert_key(client_id: int, alert_id: str) -> str:
    return f"{ENGINE_ALERT}:client:{client_id}:{alert_id}"


def _key_sql():
    return func.concat(ENGINE_ALERT, ":client:", Client.id, ":", ClientEngineAlert.alert_id)


def _recipient_clause(user_id):
    return or_(
        exists().where(User.id == user_id, User.is_active.is_(True), User.role == UserRole.admin),
        exists().where(
            Project.client_id == Client.id,
            Project.owner_id == user_id,
            Project.status.in_(_OWNED_PROJECT_STATUSES),
        ),
    )


def open_alert_clause():
    """Alerta abierta de la foto vigente del cliente (correlada con ``Client``)."""
    return and_(
        ClientEngineAlert.client_id == Client.id,
        ClientEngineAlert.resolved_at.is_(None),
        ClientEngineSnapshot.client_id == Client.id,
        ClientEngineSnapshot.engine_client_id == Client.engine_client_id,
        Client.status == ClientStatus.active,
        Client.is_internal.is_(False),
    )


def _message(row) -> str:
    parts = [row.detail.strip().rstrip(".")] if row.detail and row.detail.strip() else []
    if row.url:
        parts.append(row.url)
    when = row.detected_at.astimezone(business_zone())
    parts.append(f"Detectada por Engine el {when:%d/%m/%Y}.")
    return " · ".join(parts)


async def collect_engine_conditions(db, user_id: int, now: datetime) -> dict[str, Condition]:
    if not is_enabled("clients"):
        return {}
    rows = (await db.execute(
        select(Client.id, Client.name, ClientEngineAlert.alert_id, ClientEngineAlert.type,
               ClientEngineAlert.severity, ClientEngineAlert.title, ClientEngineAlert.detail,
               ClientEngineAlert.url, ClientEngineAlert.detected_at)
        .select_from(ClientEngineAlert)
        .join(Client, Client.id == ClientEngineAlert.client_id)
        .join(ClientEngineSnapshot, ClientEngineSnapshot.client_id == Client.id)
        .where(open_alert_clause(), _recipient_clause(user_id), module_permission(user_id, "clients"))
        .order_by(Client.id, ClientEngineAlert.detected_at.desc(), ClientEngineAlert.alert_id)
    )).all()
    result: dict[str, Condition] = {}
    for row in rows:
        key = alert_key(row.id, row.alert_id)
        if len(key) > 255:  # dedupe_key es VARCHAR(255); el id de Engine cabe de sobra
            continue
        name = row.name or f"Cliente #{row.id}"
        fingerprint = hashlib.sha256(f"{key}|{row.detected_at.isoformat()}|{row.severity}".encode()).hexdigest()
        result[key] = Condition(
            key=key,
            kind=ENGINE_ALERT,
            entity_id=row.id,
            title=f"Engine · {name}: {row.title}"[:255],
            message=_message(row),
            fingerprint=fingerprint,
            severity="critical" if row.severity == "high" else "warning",
            entity_type="client",
            entity_key=str(row.id),
            href=f"/clients/{row.id}",
        )
    return result


def engine_visibility_clause(user_id: int, *, current_only: bool = False):
    if not is_enabled("clients"):
        return false()
    source = [Client.id == Notification.entity_id, _recipient_clause(user_id)]
    if current_only:
        source.append(
            select(literal(1)).select_from(ClientEngineAlert).where(
                open_alert_clause(), Notification.dedupe_key == _key_sql(),
            ).exists()
        )
    return and_(
        Notification.user_id == user_id,
        Notification.entity_type == "client",
        Notification.type.in_(ENGINE_CONDITIONS),
        module_permission(user_id, "clients"),
        select(literal(1)).where(*source).exists(),
    )
