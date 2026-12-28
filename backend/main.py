import asyncio
import logging
import os
import uuid
from pathlib import Path

logging.basicConfig(level=logging.INFO)

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse

from backend.config import settings
from backend.api.routes import (
    auth, clients, tasks, task_categories, time_entries, users,
    dashboard, discord, projects, communications, pm,
    proposals, growth, report_policies, digests, leads, holded,
    income, expenses, expense_categories, taxes, forecasts, advisor, sync, export,
    service_templates, dailys, contacts, activity, notifications, incidents, deliveries, communication_schedules,
    changes, commands,
    client_bing, client_engine, client_dashboard, client_ga4, client_gbp, client_metrics, client_gsc, gbp, local_reports, local_report_list, client_portal, client_seo, client_share_links, investments,
    search, balance,
    inbox,
    suggestions,
    client_docs,
    scope_requests,
    extension,
    google_calendar,
    gsc,
    holidays,
    bank_import,
    usage_stats, job_runtime, ga4,
    credentials,
    web_uptime, web_watches, web_changes, web_settings, web_health,
    time_blocks,
)

# ── Re-export migration/seed functions so scripts/init_db.py keeps working ──
from backend.startup.migrations import (  # noqa: F401
    _schema_needs_startup_ddl,
    _ensure_pg_enums,
    _ensure_enum_values,
    _ensure_columns,
    _ensure_numeric_types,
    _ensure_columns_v2,
    _ensure_columns_v3,
    _ensure_columns_v4,
    _ensure_columns_v5,
    _ensure_columns_v6,
    _ensure_columns_v7,
    _ensure_columns_v8,
    _ensure_columns_v10,
    _reset_admin_password,
    _seed_national_holidays,
    _cleanup_qa_test_data,
    _ensure_categories,
    _seed_recurring_templates,
    _backfill_module_permissions,
    run_migrations,
)
from backend.startup.background_tasks import (  # noqa: F401
    _generate_recurring_instances,
    start_background_tasks,
)


async def lifespan(app: FastAPI):
    # Schema evolution is an explicit release step. A web replica never seeds,
    # repairs or migrates data and cannot start background work on a partial DB.
    from backend.db.database import engine
    from backend.startup.deployment_schema import check_deployment_ready
    await asyncio.wait_for(check_deployment_ready(engine), timeout=10)
    bg_tasks = start_background_tasks()
    logging.info("Startup ready.")
    try:
        yield
    finally:
        # Signal every worker before awaiting cleanup. An already failed task
        # must not stop shutdown while the others still hold locks or send work.
        for task in bg_tasks:
            task.cancel()
        await asyncio.gather(*bg_tasks, return_exceptions=True)


app = FastAPI(title="The Agency", version="1.0.0", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1000)

from backend.config import _is_production

if _is_production():
    _cors_raw = os.environ.get("CORS_ORIGINS", "")
    cors_origins = [o.strip() for o in _cors_raw.split(",") if o.strip()]
    if not cors_origins:
        raise RuntimeError(
            "CORS_ORIGINS must be set in production. "
            "Example: CORS_ORIGINS=https://agency.magnifytools.com"
        )
    if "*" in cors_origins:
        raise RuntimeError("CORS_ORIGINS must not contain '*' in production — this would allow any origin with credentials")
else:
    cors_origins = ["http://localhost:5177"]
    if extra := os.environ.get("CORS_ORIGINS"):
        cors_origins.extend(o.strip() for o in extra.split(",") if o.strip())

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-CSRF-Token", "X-Request-ID", "X-Agency-Client"],
)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Adds security headers to every response. HSTS only in production."""
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        if settings.AUTH_COOKIE_SECURE:
            response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains; preload"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        # setdefault: el enlace público del cliente pide "no-referrer".
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        content_type = response.headers.get("content-type", "")
        if "text/html" in content_type:
            response.headers["Content-Security-Policy"] = (
                "default-src 'self'; "
                "script-src 'self' 'unsafe-inline'; "
                "style-src 'self' 'unsafe-inline'; "
                "img-src 'self' data: https: blob:; "
                "font-src 'self' data:; "
                "connect-src 'self' https://*.supabase.co https://*.railway.app https://discord.com/api wss://*.supabase.co; "
                "frame-ancestors 'none'; "
                "base-uri 'self'; "
                "form-action 'self'"
            )
        return response


class RequestIdMiddleware(BaseHTTPMiddleware):
    """Adds X-Request-ID header to every response for traceability."""
    async def dispatch(self, request: Request, call_next):
        request_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())[:8]
        request.state.request_id = request_id
        response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        return response


app.add_middleware(RequestIdMiddleware)
app.add_middleware(SecurityHeadersMiddleware)

from backend.api.middleware.usage_tracker import UsageTrackerMiddleware
app.add_middleware(UsageTrackerMiddleware)

from backend.api.middleware.session_renewal import SessionRenewalMiddleware
app.add_middleware(SessionRenewalMiddleware)


class CsrfProtectionMiddleware(BaseHTTPMiddleware):
    """Protect cookie-authenticated mutating requests with double-submit CSRF."""

    SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
    EXEMPT_PATHS = {
        "/api/auth/login",
        "/api/auth/logout",
    }

    async def dispatch(self, request: Request, call_next):
        path = request.url.path.rstrip("/") or "/"
        if request.method in self.SAFE_METHODS or not path.startswith("/api"):
            return await call_next(request)
        if path in self.EXEMPT_PATHS:
            return await call_next(request)

        auth_header = request.headers.get("Authorization")
        auth_cookie = request.cookies.get(settings.AUTH_COOKIE_NAME)

        # Enforce CSRF only for session-cookie auth. Bearer-token API clients are unaffected.
        if auth_cookie and not auth_header:
            csrf_cookie = request.cookies.get(settings.CSRF_COOKIE_NAME)
            csrf_header = request.headers.get("X-CSRF-Token")
            if not csrf_cookie or not csrf_header or csrf_cookie != csrf_header:
                return JSONResponse(status_code=403, content={"detail": "CSRF token missing or invalid"})

        return await call_next(request)


app.add_middleware(CsrfProtectionMiddleware)


class HttpsRedirectMiddleware(BaseHTTPMiddleware):
    """Redirect HTTP to HTTPS in production (Railway sets X-Forwarded-Proto)."""
    async def dispatch(self, request: Request, call_next):
        if settings.AUTH_COOKIE_SECURE:
            proto = request.headers.get("X-Forwarded-Proto", "https")
            if proto == "http":
                url = str(request.url).replace("http://", "https://", 1)
                return RedirectResponse(url, status_code=301)
        return await call_next(request)


app.add_middleware(HttpsRedirectMiddleware)

# Global error handler — structured JSON for all unhandled exceptions
from backend.api.middleware.error_handler import unhandled_exception_handler
from sqlalchemy.exc import DataError, IntegrityError
app.add_exception_handler(DataError, unhandled_exception_handler)
app.add_exception_handler(IntegrityError, unhandled_exception_handler)
app.add_exception_handler(Exception, unhandled_exception_handler)

# ── Registro de routers ───────────────────────────────────────────────────────
# Los módulos ocultos (backend/core/modules.py) NO se registran: sus rutas no
# existen en la aplicación. El código sigue en el repositorio, listo para volver.
# Reactivar: quitar la clave de HIDDEN_MODULES, o AGENCY_HIDDEN_MODULES en Railway.
from backend.core.modules import hidden_modules  # noqa: E402

_HIDDEN = hidden_modules()

# Núcleo: siempre registrado.
_CORE_ROUTERS = [
    auth, clients, tasks, task_categories, time_entries, users, dashboard,
    projects, pm, report_policies, digests, sync, dailys, contacts, activity, notifications, incidents, deliveries, communication_schedules,
    client_dashboard, inbox, extension, google_calendar,
    gsc, ga4, usage_stats, job_runtime,
    # client_seo: Control SEO de la ficha (consultas y páginas de Search Console).
    client_seo,
    # client_gsc: Search Console en vivo de un cliente (herramientas gsc_* del MCP).
    client_gsc,
    # client_ga4: GA4 en vivo de un cliente (herramientas ga4_* del MCP).
    client_ga4,
    # client_bing: rastreo y rendimiento en Bing de las URLs clave (Control SEO).
    client_bing,
    # client_metrics: pestaña Métricas (estilo Site Kit) según el tipo de informe.
    client_metrics,
    # gbp / client_gbp: Google Business Profile (cuentas conectadas y fichas de cada cliente).
    gbp, client_gbp,
    # client_engine: Engine v1 (enlace del cliente, foto del resumen y «Actualizar»).
    client_engine,
    # local_reports: informe mensual SEO local (pestaña de la ficha del cliente).
    # local_report_list: todos los informes SEO locales, para el historial de /digests.
    local_reports, local_report_list,
    # client_share_links: el enlace de sólo lectura del cliente (/c/:token).
    client_share_links,
    # client_portal: la vista de quien tiene el acceso limitado a unos clientes.
    client_portal,
    # credentials: Accesos (contraseñas compartidas, cifradas con VAULT_KEY).
    credentials,
    # web_uptime: Webs, disponibilidad (monitor de caídas, módulo ``web``).
    web_uptime,
    # web_watches / web_changes / web_settings: Webs, vigilancia de cambios
    # (portada de Vigil; el barrido lo hace el job ``web_sweep``).
    web_watches,
    web_changes,
    web_settings,
    # web_health: dominio, certificado, robots.txt y sitemap (job ``web_health``)
    # y la revisión tras publicar de las tareas (job ``publish_checks``).
    web_health,
    # holidays: los festivos de empresa (Ajustes → Festivos, plan de la mañana).
    holidays,
    # suggestions: el botón "Sugerencias o fallos" del shell, para todos.
    suggestions,
    # client_docs: notas y enlaces de la documentación del cliente (módulo clients).
    client_docs,
    # scope_requests: peticiones fuera de alcance (ficha del cliente, módulo clients).
    scope_requests,
    # time_blocks: bloques de trabajo con hora de Mi agenda (módulo tasks).
    time_blocks,
    # changes: el Undo del shell. No es una pantalla, es la red de seguridad
    # de todas las demás — se registra siempre.
    changes, commands,
    # search: 0 llamadas, pero es la paleta ⌘K del shell, no una pantalla.
    search,
    # discord: su PANTALLA está oculta (13 visitas), pero la API se queda. El
    # dashboard lee /api/discord/settings para saber si ofrecer "Enviar a
    # Discord" en el Resumen Diario, y ese envío sí se usa (43 veces en 77
    # días, vía /api/dailys/{id}/send-discord). Apagar el router dejaría la
    # app creyendo que Discord no está configurado — el mismo error que en
    # Vigil: deducir el estado de una integración en vez de leerlo.
    discord,
]

# Opcionales: se registran solo si su módulo no está oculto. Un módulo puede
# tener varios routers (finance son ocho, proposals cuatro).
_OPTIONAL_ROUTERS = {
    "finance": [income, expenses, expense_categories, taxes, forecasts,
                advisor, bank_import, balance],
    "holded": [holded],
    "proposals": [proposals, service_templates, investments],
    "leads": [leads],
    "growth": [growth],
    "communications": [communications],
    "export": [export],
}

for _router_module in _CORE_ROUTERS:
    app.include_router(_router_module.router)

for _key, _mods in _OPTIONAL_ROUTERS.items():
    if _key in _HIDDEN:
        continue
    for _router_module in _mods:
        app.include_router(_router_module.router)

if _HIDDEN:
    logging.info(
        "Módulos ocultos (%d): %s", len(_HIDDEN), ", ".join(sorted(_HIDDEN))
    )


@app.get("/api/config")
async def get_app_config():
    """Public presentation contract shared by web and extension clients."""
    return {
        "timezone": settings.AGENCY_TIMEZONE,
        "hidden_modules": sorted(hidden_modules()),
    }


@app.get("/api/health")
async def health_check():
    """Health check endpoint for monitoring and deployment probes."""
    return {"status": "ok", "build": "v6-sprint-digest-timer", "routes": len(app.routes)}


@app.get("/api/ready")
async def readiness_check():
    from backend.db.database import engine
    from backend.startup.deployment_schema import check_deployment_ready, EXPECTED_SCHEMA_VERSION
    try:
        await asyncio.wait_for(check_deployment_ready(engine), timeout=5)
    except Exception:
        logging.exception("Readiness check failed")
        return JSONResponse(status_code=503, content={"status": "unavailable"})
    return {"status": "ready", "revision": os.environ.get("RAILWAY_GIT_COMMIT_SHA", "local"), "schema_revision": EXPECTED_SCHEMA_VERSION}


# Páginas públicas sin login. Ninguna se indexa: /acerca y /privacidad existen
# para la verificación de Google OAuth (robots.txt las deja leer para que el
# noindex se vea), y el enlace del cliente además no manda Referer.
PUBLIC_LEGAL_PATHS = ("acerca", "privacidad")
_NOINDEX = "noindex, nofollow, noarchive"


def spa_headers(full_path: str) -> dict[str, str]:
    path = full_path.strip("/")
    if path.startswith("c/"):
        return {"X-Robots-Tag": _NOINDEX, "Referrer-Policy": "no-referrer"}
    if path in PUBLIC_LEGAL_PATHS:
        return {"X-Robots-Tag": _NOINDEX}
    return {}


# Serve frontend static files in production
_frontend_dist = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if _frontend_dist.is_dir():
    app.mount("/assets", StaticFiles(directory=str(_frontend_dist / "assets")), name="static-assets")

    @app.get("/{full_path:path}")
    async def serve_spa(request: Request, full_path: str):
        # Return 404 JSON for unknown API routes instead of SPA HTML
        if full_path.startswith("api/") or full_path.startswith("api"):
            return JSONResponse(
                status_code=404,
                content={"detail": "Not found"},
            )
        file_path = (_frontend_dist / full_path).resolve()
        # Prevent path traversal: resolved path must stay inside frontend/dist
        if file_path.is_file() and file_path.is_relative_to(_frontend_dist.resolve()):
            return FileResponse(str(file_path))
        return FileResponse(str(_frontend_dist / "index.html"), headers=spa_headers(full_path))
