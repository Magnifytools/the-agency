"""Alertas de Engine en la bandeja de incidencias: YA NO se abren (29-nov-2026).

Decisión de David: nada de un aviso por artículo con caída de tráfico ni por
cada lote de URLs fuera del sitemap; solo interesa una caída GLOBAL del sitio,
y esa ya la vigila The Agency con sus propios datos de Search Console
(``client_seo_traffic_drop``, ``seo_traffic.py``). Las alertas de Engine se
siguen guardando (``client_engine_alerts``) y se ven en la tarjeta «SEO · Engine»
de la ficha del cliente.

El tipo ``engine_alert`` sigue registrado solo para que las incidencias que se
abrieron el 28-nov se cierren solas (``condition_cleared``) en la siguiente
revisión: ningún colector las propone ya.
"""
from __future__ import annotations

from sqlalchemy import and_, exists, false, func, literal, or_, select

from backend.core.modules import is_enabled
from backend.db.models import (
    Client, ClientEngineAlert, ClientEngineSnapshot, ClientStatus, Notification, Project, ProjectStatus, User,
    UserRole,
)
from backend.services.incident_conditions import module_permission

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
