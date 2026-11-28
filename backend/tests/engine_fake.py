"""Engine falso para los tests de la integración v1 (HTTP simulado con httpx.MockTransport).

Responde con las formas JSON EXACTAS del contrato (docs/integracion-engine-v1.md)
y guarda cada petición para comprobar ruta, cabecera y cuerpo. Uso:

    fake = FakeEngine()
    fake.install(monkeypatch)          # configura URL/clave y el transporte
    fake.summary[ID] = summary_json(ID)
"""
from __future__ import annotations

import json
import re
from copy import deepcopy

import httpx

from backend.config import settings
from backend.services import engine_integration

BASE = "https://engine.test"
KEY = "clave-de-prueba"
FIT = "7a83db12-0000-4000-8000-000000000001"
SAGE = "5c1f0e44-0000-4000-8000-000000000002"


def client_json(engine_id: str = FIT, *, name="Fit Generation", slug="fit-generation",
                domains=("fitgeneration.es",), agency_client_id=None) -> dict:
    return {"engine_client_id": engine_id, "slug": slug, "name": name, "domains": list(domains),
            "agency_client_id": agency_client_id,
            "engine_url": f"https://engine.magnifytools.com/?client={engine_id}"}


def summary_json(engine_id: str = FIT, **overrides) -> dict:
    body = {
        "schema": "engine-integration-v1", "engine_client_id": engine_id,
        "generated_at": "2026-11-28T10:00:00Z",
        "period": {"days": 30, "start": "2026-10-29", "end": "2026-11-28"},
        "data_freshness": {"last_maintenance_at": "2026-11-28T03:00:00Z", "last_maintenance_status": "done",
                           "last_crawl_at": None},
        "inventory": {"urls_total": 2766, "published": 2405, "new_in_period": 233, "missing_from_sitemap": 371},
        "content": {"briefings_in_progress": 0, "briefings_delivered_in_period": 0, "published_in_period": 0},
        "curation": {"pending_total": 453, "by_category": {"decay": 125, "cannibalizacion": 190, "thin": 38}},
        "decay": {"open_high": 4, "open_total": 20},
        "search": {"clicks": 385368, "impressions": 19128877, "avg_position": 12.4, "window_days": 90, "source": "gsc",
                   "start": "2026-08-30", "end": "2026-11-27", "urls_measured": 2410},
        "ai_visibility": {"last_run_at": None, "queries": 25, "aio_present": 25, "aio_cited": 5, "aio_mentioned": 6,
                          "organic_top10": 6},
        "links": {"dashboard": f"https://engine.magnifytools.com/?client={engine_id}",
                  "curation": f"https://engine.magnifytools.com/curation?client={engine_id}"},
        "unavailable": [],
    }
    body.update(overrides)
    return body


def alert_json(alert_id: str = "decay:101", *, severity="high", resolved_at=None,
               detected_at="2026-11-27T08:00:00Z", **overrides) -> dict:
    body = {"id": alert_id, "type": "decay_drop", "severity": severity,
            "title": "Caída de tráfico: /blog/proteina", "detail": "−42 % clics (14 d vs 14 d)",
            "url": "https://fitgeneration.es/blog/proteina", "urls": ["https://fitgeneration.es/blog/proteina"],
            "engine_url": "https://engine.magnifytools.com/decay?client=x",
            "detected_at": detected_at, "resolved_at": resolved_at}
    body.update(overrides)
    return body


class FakeEngine:
    def __init__(self):
        self.clients: list[dict] = [client_json(), client_json(SAGE, name="Sage", slug="sage", domains=("sage.com",),
                                                               agency_client_id=99)]
        self.summary: dict[str, dict | tuple[int, dict]] = {}
        self.alerts: dict[str, list[dict]] = {}
        self.sources: dict[str, dict[str, str]] = {}  # por cliente de Engine; por defecto todo "ok"
        self.requests: list[httpx.Request] = []
        self.fail: dict[str, httpx.Response | Exception] = {}  # "METHOD /ruta" → respuesta o excepción

    def install(self, monkeypatch, *, url: str = BASE, key: str = KEY) -> "FakeEngine":
        monkeypatch.setattr(settings, "ENGINE_INTEGRATION_URL", url)
        monkeypatch.setattr(settings, "ENGINE_INTEGRATION_KEY", key)
        monkeypatch.setattr(engine_integration, "_transport", lambda: httpx.MockTransport(self.handle))
        return self

    def calls(self, method: str | None = None) -> list[str]:
        return [f"{r.method} {r.url.path}" for r in self.requests if method is None or r.method == method]

    def _client(self, engine_id: str) -> dict | None:
        return next((c for c in self.clients if c["engine_client_id"] == engine_id), None)

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        route = f"{request.method} {path}"
        if route in self.fail:
            failure = self.fail[route]
            if isinstance(failure, Exception):
                raise failure
            return failure
        if request.headers.get("X-Engine-Integration-Key") != KEY:
            return httpx.Response(401, json={"detail": "invalid_key"})
        prefix = "/api/integration/v1"
        if not path.startswith(prefix):
            return httpx.Response(404, json={"detail": "not_found"})
        path = path[len(prefix):]
        if request.method == "GET" and path == "/clients":
            return httpx.Response(200, json={"schema": "engine-integration-v1", "clients": deepcopy(self.clients)})
        if request.method == "POST" and path == "/clients":
            body = json.loads(request.content)
            if any(c["agency_client_id"] == body["agency_client_id"] for c in self.clients):
                return httpx.Response(409, json={"detail": "agency_client_already_linked"})
            created = client_json("9e0d7c55-0000-4000-8000-000000000003", name=body["name"], slug="nuevo",
                                  domains=[body["domain"]] if body.get("domain") else [],
                                  agency_client_id=body["agency_client_id"])
            self.clients.append(created)
            return httpx.Response(201, json={"schema": "engine-integration-v1", **created})
        match = re.fullmatch(r"/clients/([0-9a-f-]+)/(link|summary|alerts)", path)
        if not match:
            return httpx.Response(404, json={"detail": "not_found"})
        engine_id, what = match.groups()
        client = self._client(engine_id)
        if client is None:
            return httpx.Response(404, json={"detail": "engine_client_not_found"})
        if what == "link" and request.method == "PUT":
            agency_id = json.loads(request.content)["agency_client_id"]
            if any(c["agency_client_id"] == agency_id and c is not client for c in self.clients):
                return httpx.Response(409, json={"detail": "agency_client_already_linked"})
            client["agency_client_id"] = agency_id
            return httpx.Response(200, json={"schema": "engine-integration-v1", **client})
        if what == "link" and request.method == "DELETE":
            client["agency_client_id"] = None
            return httpx.Response(204)
        if what == "summary":
            value = self.summary.get(engine_id, summary_json(engine_id))
            if isinstance(value, tuple):
                return httpx.Response(value[0], json=value[1])
            return httpx.Response(200, json=value)
        if what == "alerts":
            alerts = deepcopy(self.alerts.get(engine_id, []))
            sources = self.sources.get(engine_id, {"decay_drop": "ok", "crawl_errors": "ok", "sitemap_missing": "ok"})
            return httpx.Response(200, json={"schema": "engine-integration-v1", "engine_client_id": engine_id,
                                             "generated_at": "2026-11-28T10:00:00+00:00", "alerts": alerts[:200],
                                             "truncated": len(alerts) > 200, "sources": sources})
        return httpx.Response(405, json={"detail": "method_not_allowed"})
