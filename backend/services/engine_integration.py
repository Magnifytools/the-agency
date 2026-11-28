"""Cliente HTTP de la integración v1 con Engine (engine.magnifytools.com).

Contrato: ``docs/integracion-engine-v1.md`` (copia del contrato Engine ↔ The
Agency v1). The Agency llama a Engine (pull), nunca al revés:

- Base: ``ENGINE_INTEGRATION_URL`` + ``/api/integration/v1``.
- Cabecera ``X-Engine-Integration-Key: ENGINE_INTEGRATION_KEY``.
- 15 s por petición, sin reintentos (el job vuelve a pasar).
- Toda respuesta trae ``"schema": "engine-integration-v1"``; si no, se rechaza.
  Los campos que no conocemos se ignoran (el contrato permite añadirlos).

Sin URL o sin clave, ``is_configured()`` es False y nadie llama: las rutas
responden 503 ``engine_not_configured`` y el job no arranca. Un 503 de Engine
con ``engine_integration_migration_pending`` (o sin su clave) es "integración no
disponible" (``INTEGRATION_UNAVAILABLE``): el job se salta la pasada con aviso. Los errores salen
como ``EngineError`` con un código estable y un mensaje en español que se puede
enseñar tal cual; la clave no aparece nunca en un mensaje ni en el log.

Validación: estricta en la forma (tipos de cada campo conocido) y abierta en
los valores (un ``type`` o ``severity`` de alerta nuevo se acepta). Un dato que
no existe en Engine llega como ``null`` y se guarda como ``None``: nunca se
convierte en cero.
"""
from __future__ import annotations

import math
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, AsyncIterator
from uuid import UUID

import httpx

from backend.config import settings

SCHEMA = "engine-integration-v1"
PREFIX = "/api/integration/v1"
TIMEOUT_SECONDS = 15.0
HEADER = "X-Engine-Integration-Key"
MAX_ALERTS = 200  # Engine devuelve como mucho 200 alertas por respuesta.
ALERT_ID_MAX = 200
SUMMARY_DAYS = 30


class EngineError(Exception):
    """Fallo de Engine con código estable, mensaje para la interfaz y estado HTTP."""

    def __init__(self, code: str, message: str, status: int = 502):
        self.code = code
        self.message = message
        self.status = status
        super().__init__(code)


# Engine responde pero su integración no está lista: el job se salta la pasada
# con un aviso (como sin configurar) en vez de contar un fallo por cliente.
INTEGRATION_UNAVAILABLE = frozenset({"engine_integration_migration_pending", "engine_integration_disabled"})


def not_configured() -> EngineError:
    return EngineError(
        "engine_not_configured",
        "La integración con Engine no está configurada (faltan ENGINE_INTEGRATION_URL o ENGINE_INTEGRATION_KEY).",
        503,
    )


def is_configured() -> bool:
    return bool((settings.ENGINE_INTEGRATION_URL or "").strip() and (settings.ENGINE_INTEGRATION_KEY or "").strip())


def _transport() -> httpx.AsyncBaseTransport | None:
    """Gancho para los tests (``httpx.MockTransport``); en producción, el de httpx."""
    return None


# ── Tipos ────────────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class EngineClient:
    engine_client_id: UUID
    slug: str
    name: str
    domains: tuple[str, ...]
    agency_client_id: int | None
    engine_url: str | None

    def as_dict(self) -> dict:
        return {
            "engine_client_id": str(self.engine_client_id), "slug": self.slug, "name": self.name,
            "domains": list(self.domains), "agency_client_id": self.agency_client_id,
            "engine_url": self.engine_url,
        }


@dataclass(frozen=True)
class EngineAlert:
    id: str
    type: str
    severity: str
    title: str
    detail: str | None
    url: str | None
    engine_url: str | None
    urls: tuple[str, ...]
    detected_at: datetime
    resolved_at: datetime | None


@dataclass(frozen=True)
class AlertBatch:
    alerts: tuple[EngineAlert, ...]
    # Engine corta en 200 (por detected_at desc): puede haber alertas más antiguas fuera.
    truncated: bool
    # Estado de cada fuente: "ok", "unavailable" o "migration_pending". Una fuente
    # que no es "ok" no significa "sin alertas".
    sources: tuple[tuple[str, str], ...] = ()


# ── Validación ───────────────────────────────────────────────────────────────

class _Invalid(ValueError):
    pass


def _invalid(what: str) -> EngineError:
    return EngineError("invalid_response", f"Engine ha devuelto una respuesta inesperada ({what}).", 502)


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _int_or_none(value: Any, field: str) -> int | None:
    if value is None:
        return None
    if not _is_int(value) or value < 0:
        raise _Invalid(field)
    return value


def _number_or_none(value: Any, field: str) -> float | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
        raise _Invalid(field)
    return float(value)


def _str_or_none(value: Any, field: str, max_len: int = 500) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise _Invalid(field)
    return value[:max_len]


def _parse_instant(value: Any, field: str) -> datetime:
    if not isinstance(value, str):
        raise _Invalid(field)
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise _Invalid(field) from exc
    if parsed.tzinfo is None:
        raise _Invalid(field)  # el contrato exige zona (UTC)
    return parsed


def _instant_or_none(value: Any, field: str) -> str | None:
    """ISO con zona, normalizado; ``None`` si no hay dato."""
    if value is None:
        return None
    return _parse_instant(value, field).isoformat()


def _date_str(value: Any, field: str) -> str:
    if not isinstance(value, str):
        raise _Invalid(field)
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError as exc:
        raise _Invalid(field) from exc


def safe_url(value: Any) -> str | None:
    """Sólo enlaces http(s): un ``javascript:`` nunca llega a un ``href``."""
    if not isinstance(value, str):
        return None
    url = value.strip()
    if len(url) > 2000 or not url.lower().startswith(("https://", "http://")):
        return None
    return url


def _uuid(value: Any, field: str) -> UUID:
    if not isinstance(value, str):
        raise _Invalid(field)
    try:
        return UUID(value)
    except ValueError as exc:
        raise _Invalid(field) from exc


def parse_client(data: Any) -> EngineClient:
    if not isinstance(data, dict):
        raise _Invalid("cliente")
    name = data.get("name")
    slug = data.get("slug")
    if not isinstance(name, str) or not name.strip() or not isinstance(slug, str):
        raise _Invalid("cliente.name/slug")
    domains = data.get("domains", [])
    if not isinstance(domains, list) or not all(isinstance(d, str) for d in domains):
        raise _Invalid("cliente.domains")
    agency_id = data.get("agency_client_id")
    if agency_id is not None and not _is_int(agency_id):
        raise _Invalid("cliente.agency_client_id")
    return EngineClient(
        engine_client_id=_uuid(data.get("engine_client_id"), "cliente.engine_client_id"),
        slug=slug, name=name.strip()[:255],
        domains=tuple(d.strip().lower() for d in domains if d.strip()),
        agency_client_id=agency_id,
        engine_url=safe_url(data.get("engine_url")),
    )


# Campos conocidos de cada bloque del resumen. Lo que no está aquí se ignora.
_INT = "int"
_NUM = "number"
_STR = "str"
_INSTANT = "instant"
_DATE = "date"
_COUNTS = "counts"
SUMMARY_BLOCKS: dict[str, dict[str, str]] = {
    "data_freshness": {"last_maintenance_at": _INSTANT, "last_maintenance_status": _STR, "last_crawl_at": _INSTANT},
    "inventory": {"urls_total": _INT, "published": _INT, "new_in_period": _INT, "missing_from_sitemap": _INT},
    "content": {"briefings_in_progress": _INT, "briefings_delivered_in_period": _INT, "published_in_period": _INT},
    "curation": {"pending_total": _INT, "by_category": _COUNTS},
    "decay": {"open_high": _INT, "open_total": _INT},
    "search": {"clicks": _INT, "impressions": _INT, "avg_position": _NUM, "window_days": _INT, "source": _STR,
               "start": _DATE, "end": _DATE, "urls_measured": _INT},
    "ai_visibility": {"last_run_at": _INSTANT, "queries": _INT, "aio_present": _INT, "aio_cited": _INT,
                      "aio_mentioned": _INT, "organic_top10": _INT},
}


def _field(kind: str, value: Any, name: str) -> Any:
    if kind == _INT:
        return _int_or_none(value, name)
    if kind == _NUM:
        return _number_or_none(value, name)
    if kind == _STR:
        return _str_or_none(value, name, 64)
    if kind == _INSTANT:
        return _instant_or_none(value, name)
    if kind == _DATE:
        return None if value is None else _date_str(value, name)
    if value is None:
        return None
    if not isinstance(value, dict) or not all(isinstance(k, str) for k in value):
        raise _Invalid(name)
    return {k[:64]: _int_or_none(v, f"{name}.{k}") for k, v in list(value.items())[:50]}


def parse_summary(data: Any, engine_client_id: UUID) -> dict:
    """El resumen saneado: sólo bloques y campos conocidos, ``None`` donde Engine no tiene dato.

    Un bloque ausente (la función no existe en Engine) no aparece; uno a ``null``
    queda en ``None``. Un tipo incorrecto invalida el resumen entero.
    """
    if not isinstance(data, dict):
        raise _Invalid("resumen")
    if _uuid(data.get("engine_client_id"), "engine_client_id") != engine_client_id:
        raise _Invalid("engine_client_id distinto")
    summary: dict[str, Any] = {
        "engine_client_id": str(engine_client_id),
        "generated_at": _parse_instant(data.get("generated_at"), "generated_at").isoformat(),
    }
    period = data.get("period")
    if not isinstance(period, dict) or not _is_int(period.get("days")):
        raise _Invalid("period")
    summary["period"] = {"days": period["days"], "start": _date_str(period.get("start"), "period.start"),
                         "end": _date_str(period.get("end"), "period.end")}
    for block, fields in SUMMARY_BLOCKS.items():
        if block not in data:
            continue
        value = data[block]
        if value is None:
            summary[block] = None
            continue
        if not isinstance(value, dict):
            raise _Invalid(block)
        summary[block] = {name: _field(kind, value.get(name), f"{block}.{name}") for name, kind in fields.items()}
    links = data.get("links")
    if links is not None and not isinstance(links, dict):
        raise _Invalid("links")
    # Bloques que Engine no pudo leer (van a null): "sin datos (no disponible)", no cero.
    unavailable = data.get("unavailable", [])
    if not isinstance(unavailable, list) or not all(isinstance(b, str) for b in unavailable):
        raise _Invalid("unavailable")
    summary["unavailable"] = sorted({b[:32] for b in unavailable})[:20]
    summary["links"] = {
        key[:32]: url for key, url in ((k, safe_url(v)) for k, v in (links or {}).items() if isinstance(k, str))
        if url
    }
    return summary


def parse_alert(data: Any) -> EngineAlert:
    if not isinstance(data, dict):
        raise _Invalid("alerta")
    alert_id, kind, severity, title = (data.get(k) for k in ("id", "type", "severity", "title"))
    if not isinstance(alert_id, str) or not 0 < len(alert_id) <= ALERT_ID_MAX:
        raise _Invalid("alerta.id")
    if not isinstance(kind, str) or not 0 < len(kind) <= 64:
        raise _Invalid("alerta.type")
    if not isinstance(severity, str) or not 0 < len(severity) <= 16:
        raise _Invalid("alerta.severity")
    if not isinstance(title, str) or not title.strip():
        raise _Invalid("alerta.title")
    urls = data.get("urls", [])
    if not isinstance(urls, list):
        raise _Invalid("alerta.urls")
    resolved = data.get("resolved_at")
    return EngineAlert(
        id=alert_id, type=kind, severity=severity, title=title.strip()[:500],
        detail=_str_or_none(data.get("detail"), "alerta.detail", 2000),
        url=safe_url(data.get("url")), engine_url=safe_url(data.get("engine_url")),
        urls=tuple(u for u in (safe_url(v) for v in urls[:10]) if u),
        detected_at=_parse_instant(data.get("detected_at"), "alerta.detected_at"),
        resolved_at=None if resolved is None else _parse_instant(resolved, "alerta.resolved_at"),
    )


def parse_alerts(data: Any) -> AlertBatch:
    items = data.get("alerts") if isinstance(data, dict) else None
    if not isinstance(items, list):
        raise _Invalid("alerts")
    seen: set[str] = set()
    alerts = []
    for item in items:
        alert = parse_alert(item)
        if alert.id in seen:  # vienen por detected_at desc: manda la más reciente
            continue
        seen.add(alert.id)
        alerts.append(alert)
    truncated = data.get("truncated")
    if truncated is not None and not isinstance(truncated, bool):
        raise _Invalid("truncated")
    sources = data.get("sources", {})
    if not isinstance(sources, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in sources.items()):
        raise _Invalid("sources")
    return AlertBatch(
        tuple(alerts),
        truncated=truncated if truncated is not None else len(items) >= MAX_ALERTS,
        sources=tuple(sorted((k[:64], v[:32]) for k, v in sources.items())),
    )


# ── Transporte ───────────────────────────────────────────────────────────────

def _detail(response: httpx.Response) -> str | None:
    try:
        body = response.json()
    except ValueError:
        return None
    detail = body.get("detail") if isinstance(body, dict) else None
    return detail if isinstance(detail, str) else None


class EngineApi:
    """Una sesión HTTP con Engine (reutiliza la conexión entre peticiones)."""

    def __init__(self, http: httpx.AsyncClient):
        self._http = http

    async def _request(self, method: str, path: str, *, expect: int, **kwargs) -> dict | None:
        try:
            response = await self._http.request(method, f"{PREFIX}{path}", **kwargs)
        except httpx.TimeoutException as exc:
            raise EngineError("engine_timeout", "Engine no ha respondido en 15 segundos. Prueba más tarde.", 504) from exc
        except httpx.HTTPError as exc:
            raise EngineError("engine_unavailable", "No se ha podido conectar con Engine.", 502) from exc
        status = response.status_code
        if status == 401:
            raise EngineError("engine_unauthorized",
                              "Engine rechaza la clave de integración (revisa ENGINE_INTEGRATION_KEY).", 502)
        if status == 503:
            # Engine aún no está listo (sin clave, migración pendiente o su base
            # caída): integración no disponible, no un fallo nuestro.
            detail = _detail(response)
            if detail == "engine_integration_migration_pending":
                raise EngineError("engine_integration_migration_pending",
                                  "Engine todavía no tiene lista la integración (migración pendiente).", 503)
            if detail == "engine_integration_not_configured":
                raise EngineError("engine_integration_disabled",
                                  "Engine no tiene activada la integración con The Agency.", 503)
            raise EngineError("engine_unavailable", "Engine no está disponible ahora mismo.", 503)
        if status == 404:
            raise EngineError("engine_not_found", "Ese cliente no existe en Engine.", 404)
        if status == 409:
            detail = _detail(response)
            if detail == "agency_client_already_linked":
                raise EngineError("agency_client_already_linked",
                                  "Este cliente ya está enlazado a otro cliente de Engine.", 409)
            raise EngineError("engine_conflict", "Engine no acepta el cambio (conflicto).", 409)
        if status != expect:
            raise EngineError("engine_unavailable", f"Engine ha respondido con un error ({status}).", 502)
        if status == 204:
            return None
        try:
            body = response.json()
        except ValueError as exc:
            raise _invalid("no es JSON") from exc
        if not isinstance(body, dict) or body.get("schema") != SCHEMA:
            raise _invalid("versión de esquema desconocida")
        return body

    async def list_clients(self) -> list[EngineClient]:
        body = await self._request("GET", "/clients", expect=200)
        items = body.get("clients")
        try:
            if not isinstance(items, list):
                raise _Invalid("clients")
            return [parse_client(item) for item in items]
        except _Invalid as exc:
            raise _invalid(str(exc)) from exc

    @staticmethod
    def _client_response(body: dict | None) -> EngineClient:
        # Contrato: "200/201 con el cliente". Lo aceptamos en la raíz o bajo "client".
        payload = body.get("client") if isinstance(body.get("client"), dict) else body
        try:
            return parse_client(payload)
        except _Invalid as exc:
            raise _invalid(str(exc)) from exc

    async def link(self, engine_client_id: UUID, agency_client_id: int) -> EngineClient:
        body = await self._request("PUT", f"/clients/{engine_client_id}/link", expect=200,
                                   json={"agency_client_id": agency_client_id})
        client = self._client_response(body)
        if client.engine_client_id != engine_client_id:
            raise _invalid("engine_client_id distinto")
        return client

    async def unlink(self, engine_client_id: UUID) -> None:
        try:
            await self._request("DELETE", f"/clients/{engine_client_id}/link", expect=204)
        except EngineError as exc:
            if exc.code != "engine_not_found":  # ya no existe: no hay enlace que quitar
                raise

    async def create(self, name: str, agency_client_id: int, domain: str | None) -> EngineClient:
        payload: dict[str, Any] = {"name": name, "agency_client_id": agency_client_id}
        if domain:
            payload["domain"] = domain
        body = await self._request("POST", "/clients", expect=201, json=payload)
        return self._client_response(body)

    async def summary(self, engine_client_id: UUID, days: int = SUMMARY_DAYS) -> dict:
        body = await self._request("GET", f"/clients/{engine_client_id}/summary", expect=200,
                                   params={"days": days})
        try:
            return parse_summary(body, engine_client_id)
        except _Invalid as exc:
            raise _invalid(str(exc)) from exc

    async def alerts(self, engine_client_id: UUID) -> AlertBatch:
        # Sin ``since``: abiertas + resueltas en los últimos 30 días. Con
        # ``min_severity=medium``: un flag de decadencia que Engine rebaja de alta
        # a media sigue llegando (sin él desaparecería sin ``resolved_at``).
        body = await self._request("GET", f"/clients/{engine_client_id}/alerts", expect=200,
                                   params={"min_severity": "medium"})
        try:
            return parse_alerts(body)
        except _Invalid as exc:
            raise _invalid(str(exc)) from exc


@asynccontextmanager
async def open_api() -> AsyncIterator[EngineApi]:
    if not is_configured():
        raise not_configured()
    async with httpx.AsyncClient(
        base_url=settings.ENGINE_INTEGRATION_URL.strip().rstrip("/"),
        headers={HEADER: settings.ENGINE_INTEGRATION_KEY.strip(), "Accept": "application/json"},
        timeout=TIMEOUT_SECONDS,
        transport=_transport(),
        follow_redirects=False,
    ) as http:
        yield EngineApi(http)
