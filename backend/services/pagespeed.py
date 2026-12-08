"""Velocidad de la web del cliente con PageSpeed Insights (pestaña Métricas).

Una medición de Lighthouse (laboratorio) y, si Google los tiene, los datos de
usuarios reales de Chrome (CrUX) de la página o, si no, del dominio entero.
No se guarda nada en la BD: se cachea en el proceso unas horas porque cada
medición tarda ~20 s y gasta cuota.

La clave (`PAGESPEED_API_KEY`, opcional) va en la cabecera `X-goog-api-key`,
nunca en la URL: así no sale en el log de httpx.
"""
from __future__ import annotations

import time
from typing import Any, Literal

import httpx

from backend.config import settings

ENDPOINT = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed"
TIMEOUT_SECONDS = 90
CACHE_SECONDS = 6 * 3600
_CACHE_MAX = 128
Strategy = Literal["mobile", "desktop"]

# Auditorías de laboratorio que se enseñan (clave de Lighthouse → clave propia).
_LAB = {
    "largest-contentful-paint": "lcp_ms",
    "cumulative-layout-shift": "cls",
    "total-blocking-time": "tbt_ms",
    "first-contentful-paint": "fcp_ms",
    "speed-index": "speed_index_ms",
}
# Métricas de usuarios reales (CrUX) → clave propia y divisor (CLS llega ×100).
_FIELD = {
    "LARGEST_CONTENTFUL_PAINT_MS": ("lcp_ms", 1),
    "INTERACTION_TO_NEXT_PAINT": ("inp_ms", 1),
    "CUMULATIVE_LAYOUT_SHIFT_SCORE": ("cls", 100),
    "FIRST_CONTENTFUL_PAINT_MS": ("fcp_ms", 1),
}

_cache: dict[tuple[str, str], tuple[float, dict]] = {}


class PageSpeedError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def clear_cache() -> None:
    _cache.clear()


def _transport() -> httpx.AsyncBaseTransport | None:
    """Los tests lo sustituyen por un `httpx.MockTransport`."""
    return None


def _field(experience: dict | None, scope: str) -> dict | None:
    if not experience or not experience.get("metrics"):
        return None
    metrics: dict[str, Any] = {}
    for name, (key, divisor) in _FIELD.items():
        data = experience["metrics"].get(name)
        if data and data.get("percentile") is not None:
            value = data["percentile"] / divisor if divisor != 1 else data["percentile"]
            metrics[key] = {"value": round(value, 3), "category": data.get("category")}
    return {"overall": experience.get("overall_category"), "scope": scope, "metrics": metrics}


def parse(data: dict, strategy: str) -> dict:
    lighthouse = data.get("lighthouseResult") or {}
    score = ((lighthouse.get("categories") or {}).get("performance") or {}).get("score")
    audits = lighthouse.get("audits") or {}
    lab = {}
    for audit, key in _LAB.items():
        value = (audits.get(audit) or {}).get("numericValue")
        if value is not None:
            lab[key] = round(value, 3) if key == "cls" else int(round(value))
    # Datos de la página si Google los tiene; si no (o si ya son los del dominio), los del dominio.
    page_experience = data.get("loadingExperience") or {}
    field = None if page_experience.get("origin_fallback") else _field(page_experience, "page")
    if field is None:
        field = _field(data.get("originLoadingExperience"), "origin")
    return {
        "status": "ok",
        "url": lighthouse.get("finalDisplayedUrl") or lighthouse.get("finalUrl") or data.get("id"),
        "strategy": strategy,
        "score": int(round(score * 100)) if score is not None else None,
        "lab": lab,
        "field": field,
        "fetched_at": lighthouse.get("fetchTime") or data.get("analysisUTCTimestamp"),
    }


async def run(url: str, *, strategy: Strategy = "mobile", refresh: bool = False) -> dict:
    if not url.startswith(("http://", "https://")):
        raise PageSpeedError(422, "invalid_url", "La web del cliente tiene que ser una URL completa (https://…).")
    key = (url, strategy)
    hit = _cache.get(key)
    if hit and not refresh and time.monotonic() - hit[0] < CACHE_SECONDS:
        return {**hit[1], "cached": True}
    headers = {"X-goog-api-key": settings.PAGESPEED_API_KEY} if settings.PAGESPEED_API_KEY else {}
    params = {"url": url, "strategy": strategy, "category": "performance"}
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS, transport=_transport()) as http:
            response = await http.get(ENDPOINT, params=params, headers=headers)
    except httpx.TimeoutException as exc:
        raise PageSpeedError(504, "timeout", "PageSpeed ha tardado demasiado. Prueba de nuevo.") from exc
    except httpx.HTTPError as exc:
        raise PageSpeedError(502, "google_error", "No se ha podido llamar a PageSpeed.") from exc
    if response.status_code == 429:
        raise PageSpeedError(429, "rate_limited", "Google limita PageSpeed ahora mismo. Prueba en un rato.")
    if response.status_code in (400, 404, 500) and "Lighthouse" in response.text:
        raise PageSpeedError(422, "unreachable",
                             "PageSpeed no ha podido cargar la web (no responde, redirige mal o bloquea a Google).")
    if response.status_code != 200:
        raise PageSpeedError(502, "google_error", f"PageSpeed ha respondido con un error (HTTP {response.status_code}).")
    payload = parse(response.json(), strategy)
    if len(_cache) >= _CACHE_MAX:
        _cache.clear()
    _cache[key] = (time.monotonic(), payload)
    return {**payload, "cached": False}
