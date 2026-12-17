"""Google Business Profile: conexión, fichas e importación diaria.

Una o varias cuentas de Google con permiso `business.manage` (aparte de las de
Search Console: es un permiso sensible y sólo lo necesitan las cuentas que
gestionan fichas). Cada cliente enlaza una o varias fichas
(`client_gbp_locations`); el job diario `gbp` importa de cada ficha enlazada a
un cliente activo:

- cifras diarias (`gbp_daily`, Business Profile Performance API
  `fetchMultiDailyMetricsTimeSeries`): vistas en Búsqueda y Maps (móvil y
  ordenador), llamadas, cómo llegar, clics a la web, mensajes, reservas y
  pedidos/menú. 16 meses la primera vez; después, los últimos `TAIL_DAYS`
  (Google rehace los últimos días).
- búsquedas por mes (`gbp_keyword_monthly`, `searchkeywords.impressions.monthly`):
  cada mes cerrado desde hace 16 meses, una vez. Google da la cifra o, si es
  pequeña, sólo un umbral («menos de 15»).

Sólo lectura: nunca se escribe en la ficha. La red va sin transacción abierta y
en los tests nunca sale (`_transport`, ver `tests/conftest.py`).
"""
from __future__ import annotations

import asyncio
import logging
import time
from datetime import UTC, date, datetime, timedelta
from urllib.parse import urlencode

import httpx
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from backend.config import settings
from backend.core.security import decrypt_vault_secret, encrypt_vault_secret
from backend.db.bulk import insert_chunks
from backend.db.models import (
    Client, ClientGbpLocation, ClientStatus, GbpConnection, GbpDaily, GbpKeywordMonthly, GbpLocationSync,
)
from backend.services.gsc_service import _email_from_id_token, configured  # noqa: F401 — se reexporta
from backend.services.temporal import business_today

logger = logging.getLogger(__name__)

SCOPE = "https://www.googleapis.com/auth/business.manage"
SCOPES = [SCOPE, "openid", "email"]
TOKEN_URL = "https://oauth2.googleapis.com/token"
ACCOUNTS_URL = "https://mybusinessaccountmanagement.googleapis.com/v1/accounts"
INFO_URL = "https://mybusinessbusinessinformation.googleapis.com/v1"
PERF_URL = "https://businessprofileperformance.googleapis.com/v1"

# 16 meses, como Search Console (la API da hasta 18).
BACKFILL_DAYS = 486
# Google rehace los últimos días: se vuelven a pedir en cada pasada.
TAIL_DAYS = 10
# Tramos de las peticiones de cifras diarias.
CHUNK_DAYS = 180
# Búsquedas: 16 meses contando el actual; un mes se pide a partir de este día del siguiente.
KEYWORD_MONTHS = 16
KEYWORD_READY_DAY = 5
KEYWORD_MAX_PAGES = 20
KEYWORD_MAX_LENGTH = 300
MAX_LOCATIONS_PER_CLIENT = 10
LOCATIONS_CACHE_SECONDS = 300
TIMEOUT_SECONDS = 30

# Métrica de la API → columna de `gbp_daily`.
DAILY_METRICS = {
    "BUSINESS_IMPRESSIONS_MOBILE_SEARCH": "impressions_search_mobile",
    "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH": "impressions_search_desktop",
    "BUSINESS_IMPRESSIONS_MOBILE_MAPS": "impressions_maps_mobile",
    "BUSINESS_IMPRESSIONS_DESKTOP_MAPS": "impressions_maps_desktop",
    "CALL_CLICKS": "call_clicks",
    "BUSINESS_DIRECTION_REQUESTS": "direction_requests",
    "WEBSITE_CLICKS": "website_clicks",
    "BUSINESS_CONVERSATIONS": "conversations",
    "BUSINESS_BOOKINGS": "bookings",
    "BUSINESS_FOOD_ORDERS": "food_orders",
    "BUSINESS_FOOD_MENU_CLICKS": "food_menu_clicks",
}
COLUMNS = tuple(DAILY_METRICS.values())


class GbpAuthError(Exception):
    """El token ya no vale: hay que volver a conectar la cuenta."""


class GbpError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _transport() -> httpx.AsyncBaseTransport | None:
    """Los tests lo sustituyen por un `httpx.MockTransport` (nunca salen a la red)."""
    return None


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=TIMEOUT_SECONDS, transport=_transport())


# ── OAuth ─────────────────────────────────────────────────────────────


def get_auth_url(state: str) -> str:
    """Mismo redirect que Search Console (`/api/gsc/callback`): el state dice de quién es."""
    params = {
        "client_id": settings.GOOGLE_CLIENT_ID,
        "redirect_uri": settings.GSC_REDIRECT_URI,
        "response_type": "code",
        "scope": " ".join(SCOPES),
        "access_type": "offline",
        "prompt": "consent select_account",
        "state": state,
    }
    return f"https://accounts.google.com/o/oauth2/auth?{urlencode(params)}"


async def exchange_code(code: str) -> tuple[str, str | None]:
    """Devuelve (refresh_token, email). `scope_denied` si no se dio el permiso de fichas."""
    async with _client() as client:
        resp = await client.post(TOKEN_URL, data={
            "code": code,
            "client_id": settings.GOOGLE_CLIENT_ID,
            "client_secret": settings.GOOGLE_CLIENT_SECRET,
            "redirect_uri": settings.GSC_REDIRECT_URI,
            "grant_type": "authorization_code",
        })
    if resp.status_code != 200:
        logger.warning("Google Business: fallo al canjear el código (HTTP %s)", resp.status_code)
        raise ValueError("token_exchange_failed")
    data = resp.json()
    # Google deja desmarcar permisos en la pantalla de consentimiento.
    if SCOPE not in (data.get("scope") or "").split():
        raise ValueError("scope_denied")
    if not data.get("refresh_token"):
        raise ValueError("no_refresh_token")
    return data["refresh_token"], _email_from_id_token(data.get("id_token"))


async def save_connection(db, *, refresh_token: str, email: str | None, user_id: int) -> GbpConnection:
    """Añade una cuenta o renueva la que ya estaba (misma dirección de Google)."""
    email = email.lower() if email else None
    connection = (await db.scalar(select(GbpConnection).where(GbpConnection.google_email == email))
                  if email else None)
    if connection is None:
        connection = GbpConnection()
        db.add(connection)
    connection.refresh_token = encrypt_vault_secret(refresh_token)
    connection.google_email = email
    connection.status = "connected"
    connection.connected_by = user_id
    connection.connected_at = datetime.now(UTC)
    await db.flush()
    _locations_cache.pop(connection.id, None)
    return connection


async def _access_token(client: httpx.AsyncClient, encrypted_refresh_token: str) -> str:
    resp = await client.post(TOKEN_URL, data={
        "refresh_token": decrypt_vault_secret(encrypted_refresh_token),
        "client_id": settings.GOOGLE_CLIENT_ID,
        "client_secret": settings.GOOGLE_CLIENT_SECRET,
        "grant_type": "refresh_token",
    })
    if resp.status_code in (400, 401):
        # invalid_grant: revocado, caducado o la cuenta cambió la contraseña.
        raise GbpAuthError(f"HTTP {resp.status_code}")
    if resp.status_code != 200:
        raise GbpError("token_error")
    return resp.json()["access_token"]


def _error_code(resp: httpx.Response) -> str:
    if resp.status_code == 403:
        try:
            body = resp.text
        except Exception:  # noqa: BLE001
            body = ""
        # La API sin activar en el proyecto de Google Cloud (o sin la cuota aprobada).
        if "SERVICE_DISABLED" in body or "accessNotConfigured" in body or "has not been used" in body:
            return "api_disabled"
        return "no_access"
    return {404: "not_found", 429: "rate_limited"}.get(resp.status_code, "api_error")


async def _get(client: httpx.AsyncClient, token: str, url: str, params) -> dict:
    """GET con un reintento ante 429/5xx (la cuota es de 300 por minuto)."""
    for attempt in range(2):
        resp = await client.get(url, params=params, headers={"Authorization": f"Bearer {token}"})
        if resp.status_code == 200:
            return resp.json()
        if resp.status_code == 401:
            raise GbpAuthError("unauthorized")
        if resp.status_code == 429 or resp.status_code >= 500:
            if attempt == 0:
                await asyncio.sleep(2)
                continue
        raise GbpError(_error_code(resp))
    raise GbpError("api_error")  # pragma: no cover


# ── Fichas ───────────────────────────────────────────────────────────

_locations_cache: dict[int, tuple[float, list[dict]]] = {}


def clear_locations_cache() -> None:
    _locations_cache.clear()


def _address(location: dict) -> str | None:
    address = location.get("storefrontAddress") or {}
    parts = [*(address.get("addressLines") or []), address.get("locality")]
    text = ", ".join(p.strip() for p in parts if isinstance(p, str) and p.strip())
    return text[:500] or None


async def _list_locations(encrypted_refresh_token: str) -> list[dict]:
    async with _client() as client:
        token = await _access_token(client, encrypted_refresh_token)
        accounts: list[dict] = []
        page = None
        while True:
            params = {"pageSize": 20, **({"pageToken": page} if page else {})}
            data = await _get(client, token, ACCOUNTS_URL, params)
            accounts.extend(data.get("accounts") or [])
            page = data.get("nextPageToken")
            if not page:
                break
        out: list[dict] = []
        for account in accounts:
            page = None
            while True:
                params = {"pageSize": 100, "readMask": "name,title,websiteUri,storefrontAddress",
                          **({"pageToken": page} if page else {})}
                data = await _get(client, token, f"{INFO_URL}/{account['name']}/locations", params)
                for loc in data.get("locations") or []:
                    name = loc.get("name") or ""
                    if not name.startswith("locations/"):
                        continue
                    out.append({
                        "location_name": name,
                        "title": (loc.get("title") or "")[:300] or None,
                        "address": _address(loc),
                        "website": (loc.get("websiteUri") or "")[:500] or None,
                        "account": account.get("accountName"),
                    })
                page = data.get("nextPageToken")
                if not page:
                    break
    return out


async def list_locations(connection_id: int, encrypted_refresh_token: str, *, refresh: bool = False) -> list[dict]:
    """Fichas que ve una cuenta (se reutilizan 5 min: el selector y el job las piden)."""
    cached = _locations_cache.get(connection_id)
    if cached and not refresh and time.monotonic() - cached[0] < LOCATIONS_CACHE_SECONDS:
        return cached[1]
    locations = await _list_locations(encrypted_refresh_token)
    _locations_cache[connection_id] = (time.monotonic(), locations)
    return locations


async def connected_accounts(db) -> list[tuple[int, str | None, str]]:
    """(id, email, token cifrado) de las cuentas conectadas, la más antigua primero."""
    return [(c.id, c.google_email, c.refresh_token) for c in (await db.scalars(
        select(GbpConnection).where(GbpConnection.status == "connected").order_by(GbpConnection.id)
    )).all()]


async def mark_reconnect(db, connection_ids: list[int]) -> None:
    for connection_id in connection_ids:
        _locations_cache.pop(connection_id, None)
        connection = await db.get(GbpConnection, connection_id)
        if connection is not None:
            connection.status = "reconnect_required"
    if connection_ids:
        await db.commit()


async def visible_locations(accounts: list[tuple[int, str | None, str]], *,
                            list_fn=None) -> tuple[dict[str, dict], list[int]]:
    """Fichas que ven estas cuentas: (ficha → datos con `connection_id`, cuentas que Google
    rechaza). Si varias la ven, gana la primera (la más antigua). Sin BD: va a la red."""
    list_fn = list_fn or list_locations
    seen: dict[str, dict] = {}
    broken: list[int] = []
    for connection_id, email, token in accounts:
        try:
            locations = await list_fn(connection_id, token)
        except GbpAuthError:
            broken.append(connection_id)
            logger.warning("Google Business: la cuenta %s necesita reconectarse", connection_id)
            continue
        except GbpError as exc:
            logger.warning("Google Business: no se pudieron listar las fichas de la cuenta %s (%s)",
                           connection_id, exc.code)
            continue
        for loc in locations:
            seen.setdefault(loc["location_name"], {**loc, "connection_id": connection_id, "google_email": email})
    return seen, broken


# ── Cifras ───────────────────────────────────────────────────────────


def _date_params(prefix: str, day: date) -> list[tuple[str, int]]:
    return [(f"{prefix}.year", day.year), (f"{prefix}.month", day.month), (f"{prefix}.day", day.day)]


def parse_daily(data: dict) -> dict[date, dict[str, int]]:
    """Respuesta de `fetchMultiDailyMetricsTimeSeries` → {día: {columna: valor}}.
    Un día sin `value` es 0 (Google lo omite así)."""
    out: dict[date, dict[str, int]] = {}
    for multi in data.get("multiDailyMetricTimeSeries") or []:
        for series in multi.get("dailyMetricTimeSeries") or []:
            column = DAILY_METRICS.get(series.get("dailyMetric"))
            if column is None:
                continue
            for point in (series.get("timeSeries") or {}).get("datedValues") or []:
                d = point.get("date") or {}
                try:
                    day = date(int(d["year"]), int(d["month"]), int(d["day"]))
                except (KeyError, TypeError, ValueError):
                    continue
                row = out.setdefault(day, dict.fromkeys(COLUMNS, 0))
                row[column] = int(point.get("value") or 0)
    return out


async def fetch_daily(client: httpx.AsyncClient, token: str, location: str, start: date,
                      end: date) -> dict[date, dict[str, int]]:
    out: dict[date, dict[str, int]] = {}
    chunk_start = start
    while chunk_start <= end:
        chunk_end = min(end, chunk_start + timedelta(days=CHUNK_DAYS - 1))
        params = [("dailyMetrics", m) for m in DAILY_METRICS]
        params += _date_params("dailyRange.startDate", chunk_start) + _date_params("dailyRange.endDate", chunk_end)
        data = await _get(client, token, f"{PERF_URL}/{location}:fetchMultiDailyMetricsTimeSeries", params)
        out.update(parse_daily(data))
        chunk_start = chunk_end + timedelta(days=1)
    return out


def _month_start(day: date, shift: int = 0) -> date:
    index = day.year * 12 + day.month - 1 + shift
    return date(index // 12, index % 12 + 1, 1)


def keyword_floor(today: date) -> date:
    """Primer mes de búsquedas que se guarda: 16 meses contando el actual."""
    return _month_start(today, -(KEYWORD_MONTHS - 1))


def last_keyword_month(today: date) -> date:
    """El último mes cerrado cuyas búsquedas ya deberían estar (desde el día 5 del siguiente)."""
    return _month_start(today, -1 if today.day >= KEYWORD_READY_DAY else -2)


def parse_keywords(data: dict) -> list[tuple[str, int | None, int | None]]:
    out = []
    for row in data.get("searchKeywordsCounts") or []:
        keyword = (row.get("searchKeyword") or "").strip()[:KEYWORD_MAX_LENGTH]
        value = row.get("insightsValue") or {}
        impressions = int(value["value"]) if value.get("value") is not None else None
        threshold = int(value["threshold"]) if value.get("threshold") is not None else None
        if keyword and (impressions is not None or threshold is not None):
            out.append((keyword, impressions, threshold))
    return out


async def fetch_keywords(client: httpx.AsyncClient, token: str, location: str,
                         month: date) -> list[tuple[str, int | None, int | None]]:
    out: dict[str, tuple[str, int | None, int | None]] = {}
    page = None
    for _ in range(KEYWORD_MAX_PAGES):
        params = [("monthlyRange.startMonth.year", month.year), ("monthlyRange.startMonth.month", month.month),
                  ("monthlyRange.endMonth.year", month.year), ("monthlyRange.endMonth.month", month.month),
                  ("pageSize", 100)]
        if page:
            params.append(("pageToken", page))
        data = await _get(client, token, f"{PERF_URL}/{location}/searchkeywords/impressions/monthly", params)
        for row in parse_keywords(data):
            out.setdefault(row[0], row)  # recortar a 300 puede juntar dos: gana la primera
        page = data.get("nextPageToken")
        if not page:
            break
    return list(out.values())


# ── Importación ──────────────────────────────────────────────────────


async def tracked_locations(db) -> list[str]:
    """Fichas enlazadas a algún cliente activo."""
    return sorted(set((await db.scalars(
        select(ClientGbpLocation.location_name).join(Client, Client.id == ClientGbpLocation.client_id)
        .where(Client.status == ClientStatus.active)
    )).all()))


async def _record_state(db, location: str, **values) -> None:
    values = {"last_synced_at": datetime.now(UTC), **values}
    await db.execute(
        pg_insert(GbpLocationSync).values(location_name=location, **values)
        .on_conflict_do_update(index_elements=[GbpLocationSync.location_name], set_=values)
    )
    await db.commit()


async def sync_location(session_factory, location: str, connection_id: int, encrypted_refresh_token: str,
                        *, today: date) -> dict:
    """Importa una ficha: cifras diarias y meses de búsquedas que faltan."""
    async with session_factory() as db:
        state = await db.get(GbpLocationSync, location)
        backfilled_at = state.backfilled_at if state else None
        last = state.last_data_date if state else None
        keywords_through = state.keywords_through if state else None
    backfilled = backfilled_at is not None
    end = today - timedelta(days=1)
    start = (last - timedelta(days=TAIL_DAYS)) if backfilled and last else today - timedelta(days=BACKFILL_DAYS)
    floor = keyword_floor(today)
    target = last_keyword_month(today)
    month = max(floor, _month_start(keywords_through, 1)) if keywords_through else floor
    months: list[date] = []
    while month <= target:
        months.append(month)
        month = _month_start(month, 1)

    # Red, sin transacción abierta.
    async with _client() as client:
        token = await _access_token(client, encrypted_refresh_token)
        daily = await fetch_daily(client, token, location, start, end)
        keywords = {m: await fetch_keywords(client, token, location, m) for m in months}

    # Último día con algún dato: los días que Google aún no tiene vienen sin valor (= 0).
    with_data = [d for d, row in daily.items() if any(row.values())]
    new_last = max(with_data) if with_data else None
    if new_last is not None and last is not None and new_last < last:
        new_last = last
    rows = [{"location_name": location, "date": d, **row} for d, row in sorted(daily.items())
            if new_last is not None and d <= new_last]

    async with session_factory() as db:
        if rows:
            # Reemplazo del tramo pedido (hasta el último día con datos).
            await db.execute(delete(GbpDaily).where(
                GbpDaily.location_name == location, GbpDaily.date >= start, GbpDaily.date <= new_last))
            for chunk in insert_chunks(GbpDaily, rows):
                await db.execute(pg_insert(GbpDaily).values(list(chunk)))
        done_through = keywords_through
        for m in months:
            found = keywords[m]
            # El último mes sólo cuenta como hecho si Google ya da algo (puede tardar unos días más).
            if m == target and not found:
                continue
            await db.execute(delete(GbpKeywordMonthly).where(
                GbpKeywordMonthly.location_name == location, GbpKeywordMonthly.month == m))
            values = [{"location_name": location, "month": m, "keyword": k, "impressions": i, "threshold": t}
                      for k, i, t in found]
            for chunk in insert_chunks(GbpKeywordMonthly, values):
                await db.execute(pg_insert(GbpKeywordMonthly).values(list(chunk)))
            done_through = m
        await db.commit()
        await _record_state(
            db, location, connection_id=connection_id, error_code=None,
            last_data_date=new_last or last, keywords_through=done_through,
            backfilled_at=backfilled_at or datetime.now(UTC),
        )
    return {"days": len(rows), "keyword_months": len(months)}


async def prune(db, *, today: date) -> dict:
    """Retención: búsquedas de hace más de 16 meses y todo lo de fichas que ningún
    cliente activo tiene enlazadas (cliente Antiguo, desenlazada o borrado)."""
    tracked = await tracked_locations(db)
    removed = {}
    for model in (GbpDaily, GbpKeywordMonthly, GbpLocationSync):
        stmt = delete(model)
        if tracked:
            stmt = stmt.where(model.location_name.notin_(tracked))
        removed[model.__tablename__] = (await db.execute(stmt)).rowcount or 0
    removed["old_keywords"] = (await db.execute(delete(GbpKeywordMonthly).where(
        GbpKeywordMonthly.month < keyword_floor(today)))).rowcount or 0
    await db.commit()
    return removed


async def purge_connection_data(db, connection_id: int) -> dict:
    """Borra las cifras de las fichas que se importaban con esta cuenta (al
    desconectar con `purge_data`). `delete()` masivo: fuera del Deshacer."""
    locations = list((await db.scalars(
        select(GbpLocationSync.location_name).where(GbpLocationSync.connection_id == connection_id)
    )).all())
    rows = 0
    if locations:
        rows = (await db.execute(delete(GbpDaily).where(GbpDaily.location_name.in_(locations)))).rowcount or 0
        await db.execute(delete(GbpKeywordMonthly).where(GbpKeywordMonthly.location_name.in_(locations)))
        await db.execute(delete(GbpLocationSync).where(GbpLocationSync.location_name.in_(locations)))
    return {"locations": len(locations), "daily_rows": rows}


async def sync_all(session_factory, *, list_fn=None, sync_fn=None, today: date | None = None) -> dict:
    """Una pasada: retención y, con alguna cuenta conectada, cada ficha enlazada con la cuenta que la ve."""
    today = today or business_today()
    sync_fn = sync_fn or sync_location
    async with session_factory() as db:
        pruned = await prune(db, today=today)
        locations = await tracked_locations(db)
        any_connected = await db.scalar(
            select(GbpConnection.id).where(GbpConnection.status == "connected").limit(1))
        if any_connected is None:
            has_any = await db.scalar(select(GbpConnection.id).limit(1))
            return {"status": "reconnect_required" if has_any else "not_connected",
                    "synced": 0, "failed": 0, "pruned": pruned}
    if not locations:
        return {"status": "ok", "synced": 0, "failed": 0, "pruned": pruned}

    async with session_factory() as db:
        accounts = await connected_accounts(db)
    seen, broken = await visible_locations(accounts, list_fn=list_fn)
    async with session_factory() as db:
        await mark_reconnect(db, broken)
    tokens = {cid: token for cid, _email, token in accounts if cid not in broken}

    synced = failed = 0
    for location in locations:
        info = seen.get(location)
        connection_id = info["connection_id"] if info else None
        if connection_id is None or connection_id not in tokens:
            async with session_factory() as db:
                await _record_state(db, location, error_code="no_access", connection_id=None)
            failed += 1
            continue
        try:
            await sync_fn(session_factory, location, connection_id, tokens[connection_id], today=today)
            synced += 1
        except GbpAuthError:
            async with session_factory() as db:
                await mark_reconnect(db, [connection_id])
            tokens.pop(connection_id, None)
            broken.append(connection_id)
            failed += 1
        except GbpError as exc:
            failed += 1
            logger.warning("Google Business: fallo al importar %s (%s)", location, exc.code)
            async with session_factory() as db:
                await _record_state(db, location, error_code=exc.code, connection_id=connection_id)
    status = "reconnect_required" if broken and not synced else "ok"
    return {"status": status, "synced": synced, "failed": failed, "pruned": pruned}
