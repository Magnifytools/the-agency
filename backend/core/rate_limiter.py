"""Rate limiters with Redis backend (fallback to in-memory).

When REDIS_URL is configured, counters are shared across workers.
If Redis is unavailable, the limiter degrades to local in-memory mode.
"""
from __future__ import annotations

import logging
import time
import uuid
from collections import defaultdict
from typing import Callable

from fastapi import HTTPException, status

from backend.config import settings

try:
    import redis
except Exception:  # pragma: no cover - optional dependency
    redis = None


logger = logging.getLogger(__name__)


def _build_redis_client() -> "redis.Redis | None":
    if not settings.REDIS_URL:
        return None
    if redis is None:
        logger.warning("REDIS_URL configured but redis package is not installed; using in-memory rate limiter")
        return None
    try:
        client = redis.Redis.from_url(
            settings.REDIS_URL,
            decode_responses=True,
            socket_connect_timeout=0.5,
            socket_timeout=0.5,
        )
        client.ping()
        logger.info("Rate limiter using Redis backend")
        return client
    except Exception as exc:  # pragma: no cover - depends on runtime infra
        logger.warning("Redis unavailable for rate limiter (%s); using in-memory fallback", exc)
        return None


_shared_redis: "redis.Redis | None" = _build_redis_client()


class _SlidingWindowLimiter:
    def __init__(self, prefix: str, detail_fn: Callable[[int, int], str]) -> None:
        self._prefix = prefix
        self._detail_fn = detail_fn
        self._requests: dict[str, list[float]] = defaultdict(list)

    def _raise_limit(self, max_requests: int, window_seconds: int) -> None:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=self._detail_fn(max_requests, window_seconds),
        )

    def _check_memory(self, key: str, max_requests: int, window_seconds: int) -> None:
        now = time.monotonic()
        cutoff = now - window_seconds
        pruned = [t for t in self._requests[key] if t > cutoff]
        if len(pruned) >= max_requests:
            self._requests[key] = pruned
            self._raise_limit(max_requests, window_seconds)
        pruned.append(now)
        self._requests[key] = pruned

    def _check_redis(self, redis_client: "redis.Redis", key: str, max_requests: int, window_seconds: int) -> None:
        now = time.time()
        cutoff = now - window_seconds
        redis_key = f"{self._prefix}:{key}"

        # Prune old entries and read current size.
        pipe = redis_client.pipeline()
        pipe.zremrangebyscore(redis_key, 0, cutoff)
        pipe.zcard(redis_key)
        _, current_count = pipe.execute()

        if int(current_count) >= max_requests:
            self._raise_limit(max_requests, window_seconds)

        # Append current request and keep key ttl bounded to window.
        member = f"{now}:{uuid.uuid4().hex}"
        pipe = redis_client.pipeline()
        pipe.zadd(redis_key, {member: now})
        pipe.expire(redis_key, window_seconds + 10)
        pipe.execute()

    def check(self, key: str | int, max_requests: int, window_seconds: int) -> None:
        global _shared_redis
        normalized = str(key)
        if _shared_redis is not None:
            try:
                self._check_redis(_shared_redis, normalized, max_requests, window_seconds)
                return
            except HTTPException:
                raise
            except Exception as exc:  # pragma: no cover - depends on runtime infra
                logger.warning("Redis limiter fallback to memory (%s): %s", self._prefix, exc)
                _shared_redis = None
        self._check_memory(normalized, max_requests, window_seconds)


class RateLimiter:
    """Sliding-window limiter for AI endpoints."""

    def __init__(self) -> None:
        self._limiter = _SlidingWindowLimiter(
            prefix="rate:ai",
            detail_fn=lambda max_requests, window_seconds: (
                "Demasiadas solicitudes de IA. "
                f"Límite: {max_requests} por {window_seconds // 60} minuto(s). "
                "Intenta de nuevo en unos segundos."
            ),
        )

    def check(self, user_id: int, max_requests: int, window_seconds: int) -> None:
        self._limiter.check(user_id, max_requests, window_seconds)


class LoginRateLimiter:
    """Sliding-window limiter for login attempts keyed by email/IP."""

    def __init__(self) -> None:
        self._limiter = _SlidingWindowLimiter(
            prefix="rate:login",
            detail_fn=lambda _max_requests, _window_seconds: "Demasiados intentos de login. Intenta de nuevo en unos minutos.",
        )

    def check(self, key: str, max_requests: int, window_seconds: int) -> None:
        self._limiter.check(key, max_requests, window_seconds)


class PublicLinkRateLimiter:
    """Sliding-window limiter for the public client link, keyed by IP."""

    def __init__(self) -> None:
        self._limiter = _SlidingWindowLimiter(
            prefix="rate:public-link",
            detail_fn=lambda _max_requests, _window_seconds: "Demasiadas visitas seguidas. Espera un minuto y vuelve a intentarlo.",
        )

    def check(self, key: str, max_requests: int, window_seconds: int) -> None:
        self._limiter.check(key, max_requests, window_seconds)


class CredentialRevealLimiter:
    """Sliding-window limiter for revealing/copying shared credentials, per user."""

    def __init__(self) -> None:
        self._limiter = _SlidingWindowLimiter(
            prefix="rate:credential-reveal",
            detail_fn=lambda _max_requests, _window_seconds: "Demasiadas contraseñas vistas seguidas. Espera un minuto.",
        )

    def check(self, user_id: int, max_requests: int, window_seconds: int) -> None:
        self._limiter.check(user_id, max_requests, window_seconds)


class WebProbeLimiter:
    """Sliding-window limiter for one-off website probes ("Probar ahora"), per user."""

    def __init__(self, prefix: str = "rate:web-probe") -> None:
        self._limiter = _SlidingWindowLimiter(
            prefix=prefix,
            detail_fn=lambda _max_requests, _window_seconds: "Demasiadas comprobaciones seguidas. Espera un minuto.",
        )

    def check(self, user_id: int, max_requests: int, window_seconds: int) -> None:
        self._limiter.check(user_id, max_requests, window_seconds)


ai_limiter = RateLimiter()
web_probe_limiter = WebProbeLimiter()
# "Probar esta configuración" y leer un sitemap: piden la web del cliente desde
# la propia petición (como mucho 20 s / 60 s).
web_preview_limiter = WebProbeLimiter("rate:web-preview")
login_limiter = LoginRateLimiter()
public_link_limiter = PublicLinkRateLimiter()
credential_reveal_limiter = CredentialRevealLimiter()


class PdfExportLimiter:
    """Sliding-window limiter for PDF exports (CPU en el servidor), per user or IP."""

    def __init__(self, prefix: str = "rate:pdf-export") -> None:
        self._limiter = _SlidingWindowLimiter(
            prefix=prefix,
            detail_fn=lambda _max_requests, _window_seconds: "Demasiados PDF seguidos. Espera un minuto.",
        )

    def check(self, key: str | int, max_requests: int, window_seconds: int) -> None:
        self._limiter.check(key, max_requests, window_seconds)


# Descargar el resumen en PDF: con sesión, por usuario; desde el enlace público, por IP.
pdf_export_limiter = PdfExportLimiter()
public_pdf_limiter = PdfExportLimiter("rate:public-pdf")


class GscLiveLimiter:
    """Sliding-window limiter for live Search Console queries (MCP), per user."""

    def __init__(self) -> None:
        self._limiter = _SlidingWindowLimiter(
            prefix="rate:gsc-live",
            detail_fn=lambda _max_requests, _window_seconds: (
                "Demasiadas consultas a Search Console seguidas. Espera un minuto."
            ),
        )

    def check(self, key: str | int, max_requests: int, window_seconds: int) -> None:
        self._limiter.check(key, max_requests, window_seconds)


# Cada consulta en vivo son tres llamadas a Google (filas, totales y último día).
gsc_live_limiter = GscLiveLimiter()


class Ga4LiveLimiter:
    """Sliding-window limiter for live GA4 queries (MCP), per user."""

    def __init__(self) -> None:
        self._limiter = _SlidingWindowLimiter(
            prefix="rate:ga4-live",
            detail_fn=lambda _max_requests, _window_seconds: (
                "Demasiadas consultas a GA4 seguidas. Espera un minuto."
            ),
        )

    def check(self, key: str | int, max_requests: int, window_seconds: int) -> None:
        self._limiter.check(key, max_requests, window_seconds)


# Cada consulta en vivo son dos llamadas a Google (informe con totales y último día).
ga4_live_limiter = Ga4LiveLimiter()


class BingLiveLimiter:
    """Sliding-window limiter for live Bing Webmaster checks, per user."""

    def __init__(self) -> None:
        self._limiter = _SlidingWindowLimiter(
            prefix="rate:bing-live",
            detail_fn=lambda _max_requests, _window_seconds: (
                "Demasiadas comprobaciones en Bing seguidas. Espera un minuto."
            ),
        )

    def check(self, key: str | int, max_requests: int, window_seconds: int) -> None:
        self._limiter.check(key, max_requests, window_seconds)


# Cada comprobación son hasta 26 llamadas a Bing y gastan la cuota de la web.
bing_live_limiter = BingLiveLimiter()


class EngineRefreshLimiter:
    """Sliding-window limiter for the manual Engine v1 refresh, per user."""

    def __init__(self) -> None:
        self._limiter = _SlidingWindowLimiter(
            prefix="rate:engine-refresh",
            detail_fn=lambda _max_requests, _window_seconds: (
                "Demasiadas actualizaciones de Engine seguidas. Espera un minuto."
            ),
        )

    def check(self, key: str | int, max_requests: int, window_seconds: int) -> None:
        self._limiter.check(key, max_requests, window_seconds)


# «Actualizar» de la tarjeta «SEO · Engine»: resumen + alertas (dos llamadas).
engine_refresh_limiter = EngineRefreshLimiter()


class MetricsLiveLimiter:
    """Sliding-window limiter for the live blocks of the Métricas tab (GA4 and PageSpeed), per user."""

    def __init__(self) -> None:
        self._limiter = _SlidingWindowLimiter(
            prefix="rate:metrics-live",
            detail_fn=lambda _max_requests, _window_seconds: (
                "Demasiadas consultas en vivo seguidas. Espera un minuto."
            ),
        )

    def check(self, key: str | int, max_requests: int, window_seconds: int) -> None:
        self._limiter.check(key, max_requests, window_seconds)


# Canales de GA4 en vivo (2-3 llamadas) y PageSpeed (una medición, ~20 s).
metrics_live_limiter = MetricsLiveLimiter()
