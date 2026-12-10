"""Pestaña Métricas del cliente (estilo Site Kit): un periodo, su comparación y
las métricas clave según el tipo de informe del cliente (`Client.report_profile`).

Lee SÓLO lo importado por los jobs diarios (sin llamadas a Google):
- Search Console: `gsc_daily` (totales y serie diaria) y, si el periodo cae en
  los 120 días del detalle, `gsc_query_daily` / `gsc_page_daily` (búsquedas y
  páginas principales, marca frente a genéricas).
- GA4: `ga4_daily` (sesiones, eventos clave, visitas desde IA) y
  `ga4_lead_daily` (leads por landing).
- Google Business Profile: `gbp_daily` y `gbp_keyword_monthly` de las fichas
  enlazadas al cliente (`services/gbp_metrics.py`).

Lo que no se importa (canales, landings y ecommerce de GA4) lo trae
`live_analytics` en vivo y lo de velocidad `services/pagespeed.py`; la pestaña
los pide aparte para que un fallo de Google no tumbe el resto.

Comparaciones: periodo anterior de la misma duración (justo antes) y el mismo
periodo del año anterior (mes natural → el mismo mes; si no, 364 días antes
para que coincidan los días de la semana).
"""
from __future__ import annotations

import asyncio
import calendar
import time
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any, Literal
from urllib.parse import unquote, urlsplit

from sqlalchemy import func, select

from backend.db.models import (
    Client, Ga4Daily, Ga4LeadDaily, Ga4PropertySync, GscDaily, GscDetailSync, GscSiteSync,
)
from backend.services import ga4_live, ga4_service, gbp_metrics, seo_control
from backend.services.gsc_service import normalize_site_url
from backend.services.temporal import business_today

Profile = Literal["local", "leads", "ecommerce", "content"]
Preset = Literal["7d", "28d", "90d", "last_month", "custom"]
PRESET_DAYS = {"7d": 7, "28d": 28, "90d": 90}
MAX_CUSTOM_DAYS = 366
TOP_ROWS = 10
# Sin datos importados todavía: los rangos móviles acaban aquí (Search Console tarda ~2 días).
DEFAULT_LAG_DAYS = 2
# Días del detalle de Search Console por consulta y página (job `gsc_detail`).
DETAIL_RETENTION_DAYS = 120


class MetricsError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


# ── Periodo ──────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Range:
    start: date
    end: date

    @property
    def days(self) -> int:
        return (self.end - self.start).days + 1

    def as_dict(self) -> dict:
        return {"start": self.start.isoformat(), "end": self.end.isoformat(), "days": self.days}


@dataclass(frozen=True)
class Period:
    current: Range
    previous: Range
    year_ago: Range
    preset: str
    natural_month: bool

    def as_dict(self) -> dict:
        return {"preset": self.preset, "natural_month": self.natural_month,
                "current": self.current.as_dict(), "previous": self.previous.as_dict(),
                "year_ago": self.year_ago.as_dict()}


def _month_range(year: int, month: int) -> Range:
    return Range(date(year, month, 1), date(year, month, calendar.monthrange(year, month)[1]))


def _shift_month(day: date, months: int) -> Range:
    index = day.year * 12 + day.month - 1 + months
    return _month_range(index // 12, index % 12 + 1)


def _is_natural_month(r: Range) -> bool:
    return r.start.day == 1 and r.end == _month_range(r.start.year, r.start.month).end


def build_period(current: Range, preset: str) -> Period:
    if _is_natural_month(current):
        return Period(current, _shift_month(current.start, -1), _shift_month(current.start, -12), preset, True)
    previous = Range(current.start - timedelta(days=current.days), current.start - timedelta(days=1))
    year_ago = Range(current.start - timedelta(days=364), current.end - timedelta(days=364))
    return Period(current, previous, year_ago, preset, False)


def resolve_period(preset: str, start: date | None, end: date | None, *, anchor: date,
                   today: date) -> Period:
    """`anchor` = último día con datos (los rangos móviles acaban ahí)."""
    if preset in PRESET_DAYS:
        days = PRESET_DAYS[preset]
        return build_period(Range(anchor - timedelta(days=days - 1), anchor), preset)
    if preset == "last_month":
        return build_period(_shift_month(today.replace(day=1), -1), preset)
    if preset == "custom":
        if start is None or end is None:
            raise MetricsError(422, "invalid_dates", "Un rango propio necesita inicio y fin.")
        if start > end:
            raise MetricsError(422, "invalid_dates", "El inicio no puede ser posterior al fin.")
        if end >= today:
            raise MetricsError(422, "invalid_dates", "El rango tiene que acabar antes de hoy.")
        if (end - start).days + 1 > MAX_CUSTOM_DAYS:
            raise MetricsError(422, "invalid_dates", f"El rango es de {MAX_CUSTOM_DAYS} días como mucho.")
        return build_period(Range(start, end), preset)
    raise MetricsError(422, "invalid_preset", "Periodo no válido.")


async def data_anchor(db, client: Client, *, today: date) -> date:
    """El último día con datos de las fuentes que tiene el cliente (el menor: así todas están completas)."""
    days: list[date] = []
    site = normalize_site_url(client.gsc_url)
    if site:
        sync = await db.get(GscSiteSync, site)
        if sync and sync.last_data_date:
            days.append(sync.last_data_date)
    pid = ga4_service.normalize_property(client.ga4_property_id)
    if pid:
        state = await db.get(Ga4PropertySync, pid)
        if state and state.last_data_date:
            days.append(state.last_data_date)
    gbp_last = await gbp_metrics.last_data_date(db, client.id)
    if gbp_last:
        days.append(gbp_last)
    return min(days) if days else today - timedelta(days=DEFAULT_LAG_DAYS)


# ── Utilidades ───────────────────────────────────────────────────────


def pct(current: float | None, previous: float | None) -> float | None:
    if current is None or not previous:
        return None
    return round((current - previous) * 100 / previous, 1)


def _covered(first: date | None, last: date | None, r: Range) -> bool:
    return first is not None and last is not None and first <= r.start and last >= r.end


# ── Search Console ───────────────────────────────────────────────────


async def _gsc_totals(db, site: str, r: Range) -> dict:
    clicks, impressions, weighted = (await db.execute(select(
        func.coalesce(func.sum(GscDaily.clicks), 0),
        func.coalesce(func.sum(GscDaily.impressions), 0),
        func.coalesce(func.sum(GscDaily.position * GscDaily.impressions), 0),
    ).where(GscDaily.site_url == site, GscDaily.date >= r.start, GscDaily.date <= r.end))).one()
    clicks, impressions = int(clicks), int(impressions)
    return {
        "clicks": clicks,
        "impressions": impressions,
        "ctr": round(clicks * 100 / impressions, 2) if impressions else None,
        "position": round(float(weighted) / impressions, 1) if impressions else None,
    }


def _round1(value: float | None) -> float | None:
    return round(value, 1) if value is not None else None


def _page_label(url: str) -> str:
    """Ruta legible de la página (sin dominio), tal cual: el listado enlaza a la URL completa."""
    parts = urlsplit(url or "")
    path = unquote(parts.path or "/")
    return f"{path}?{parts.query}" if parts.query else path


def _top_rows(aggs: dict[str, seo_control.Agg], previous_ok: bool, label) -> list[dict]:
    ordered = sorted(aggs.items(), key=lambda kv: (-kv[1].clicks, -kv[1].impressions, kv[0]))
    rows = []
    for key, agg in ordered:
        if agg.clicks <= 0 and agg.impressions <= 0:
            continue
        rows.append({
            "key": key,
            "label": label(key),
            "clicks": agg.clicks,
            "impressions": agg.impressions,
            "position": _round1(seo_control.weighted_position(agg.weighted, agg.impressions)),
            "previous_clicks": agg.prev_clicks if previous_ok else None,
            "clicks_change_pct": pct(agg.clicks, agg.prev_clicks) if previous_ok else None,
        })
        if len(rows) >= TOP_ROWS:
            break
    return rows


async def search_block(db, client: Client, period: Period, *, today: date) -> dict:
    site = normalize_site_url(client.gsc_url)
    if site is None:
        return {"status": "no_property"}
    sync = await db.get(GscSiteSync, site)
    if sync is None or sync.backfilled_at is None:
        return {"status": "not_synced", "site_url": site, "error_code": sync.error_code if sync else None}
    first = await db.scalar(select(func.min(GscDaily.date)).where(GscDaily.site_url == site))
    last = sync.last_data_date
    cur = period.current
    current = await _gsc_totals(db, site, cur)
    previous = await _gsc_totals(db, site, period.previous) if _covered(first, last, period.previous) else None
    year_ago = await _gsc_totals(db, site, period.year_ago) if _covered(first, last, period.year_ago) else None
    series_rows = (await db.execute(
        select(GscDaily.date, GscDaily.clicks, GscDaily.impressions)
        .where(GscDaily.site_url == site, GscDaily.date >= cur.start, GscDaily.date <= cur.end)
        .order_by(GscDaily.date)
    )).all()

    detail: dict[str, Any] = {"available": False, "queries": [], "pages": [], "brand": None}
    detail_sync = await db.get(GscDetailSync, site)
    floor = today - timedelta(days=DETAIL_RETENTION_DAYS)
    if detail_sync and detail_sync.backfilled_at and cur.start > floor:
        # Contiguo a propósito: las sumas "anteriores" son las de [previous.start, current.start).
        contiguous = period.previous.end + timedelta(days=1) == cur.start
        previous_ok = contiguous and period.previous.start > floor
        prev_start = period.previous.start if previous_ok else cur.start
        queries = await seo_control.range_aggregates(db, site, start=cur.start, previous_start=prev_start,
                                                     end=cur.end, dimension="query")
        pages = await seo_control.range_aggregates(db, site, start=cur.start, previous_start=prev_start,
                                                   end=cur.end, dimension="page")
        matcher = seo_control.BrandMatcher(list(client.brand_terms or []))
        brand = None
        if client.brand_terms:
            brand_clicks = sum(a.clicks for q, a in queries.items() if matcher(q))
            identified = sum(a.clicks for a in queries.values())
            brand = {
                "brand_clicks": brand_clicks,
                "generic_clicks": identified - brand_clicks,
                # Sólo sobre los clics de búsquedas que Google identifica (no se reparte lo oculto).
                "identified_clicks": identified,
                "hidden_clicks": max(current["clicks"] - identified, 0),
            }
        detail = {
            "available": True,
            "previous_available": previous_ok,
            "queries": _top_rows(queries, previous_ok, lambda k: k),
            "pages": _top_rows(pages, previous_ok, _page_label),
            "brand": brand,
        }
    return {
        "status": "ok",
        "site_url": site,
        "last_data_date": last.isoformat() if last else None,
        "complete": last is not None and last >= cur.end,
        "current": current,
        "previous": previous,
        "year_ago": year_ago,
        "series": [{"date": d.isoformat(), "clicks": int(c), "impressions": int(i)} for d, c, i in series_rows],
        "detail": detail,
    }


# ── GA4 importado ────────────────────────────────────────────────────


async def _ga4_totals(db, pid: str, r: Range) -> dict:
    sessions, key_events, ai_sessions = (await db.execute(select(
        func.coalesce(func.sum(Ga4Daily.sessions), 0),
        func.coalesce(func.sum(Ga4Daily.key_events), 0),
        func.coalesce(func.sum(Ga4Daily.ai_sessions), 0),
    ).where(Ga4Daily.property_id == pid, Ga4Daily.date >= r.start, Ga4Daily.date <= r.end))).one()
    sessions = int(sessions)
    key_events = round(float(key_events), 1)
    return {
        "sessions": sessions,
        "key_events": key_events,
        "ai_sessions": int(ai_sessions),
        "conversion_rate": round(key_events * 100 / sessions, 2) if sessions else None,
    }


async def _leads_total(db, pid: str, r: Range) -> int:
    return int(await db.scalar(select(func.coalesce(func.sum(Ga4LeadDaily.leads), 0)).where(
        Ga4LeadDaily.property_id == pid, Ga4LeadDaily.date >= r.start, Ga4LeadDaily.date <= r.end)) or 0)


async def _leads_block(db, pid: str, period: Period) -> dict | None:
    first, last = (await db.execute(select(func.min(Ga4LeadDaily.date), func.max(Ga4LeadDaily.date))
                                    .where(Ga4LeadDaily.property_id == pid))).one()
    if first is None:
        return None
    cur = period.current
    rows = (await db.execute(
        select(Ga4LeadDaily.landing_page, func.sum(Ga4LeadDaily.leads).label("leads"))
        .where(Ga4LeadDaily.property_id == pid, Ga4LeadDaily.date >= cur.start, Ga4LeadDaily.date <= cur.end)
        .group_by(Ga4LeadDaily.landing_page)
        .order_by(func.sum(Ga4LeadDaily.leads).desc(), Ga4LeadDaily.landing_page)
        .limit(TOP_ROWS)
    )).all()
    previous_ok = first <= period.previous.start
    year_ok = first <= period.year_ago.start
    return {
        "current": await _leads_total(db, pid, cur),
        "previous": await _leads_total(db, pid, period.previous) if previous_ok else None,
        "year_ago": await _leads_total(db, pid, period.year_ago) if year_ok else None,
        "last_data_date": last.isoformat() if last else None,
        "landings": [{"landing_page": landing, "leads": int(leads)} for landing, leads in rows],
    }


async def analytics_block(db, client: Client, period: Period) -> dict:
    pid = ga4_service.normalize_property(client.ga4_property_id)
    if pid is None:
        return {"status": "no_property"}
    state = await db.get(Ga4PropertySync, pid)
    if state is None or state.backfilled_at is None:
        return {"status": "not_synced", "property_id": pid, "error_code": state.error_code if state else None}
    first = await db.scalar(select(func.min(Ga4Daily.date)).where(Ga4Daily.property_id == pid))
    last = state.last_data_date
    cur = period.current
    series_rows = (await db.execute(
        select(Ga4Daily.date, Ga4Daily.sessions, Ga4Daily.key_events)
        .where(Ga4Daily.property_id == pid, Ga4Daily.date >= cur.start, Ga4Daily.date <= cur.end)
        .order_by(Ga4Daily.date)
    )).all()
    return {
        "status": "ok",
        "property_id": pid,
        "last_data_date": last.isoformat() if last else None,
        "complete": last is not None and last >= cur.end,
        "current": await _ga4_totals(db, pid, cur),
        "previous": await _ga4_totals(db, pid, period.previous) if _covered(first, last, period.previous) else None,
        "year_ago": await _ga4_totals(db, pid, period.year_ago) if _covered(first, last, period.year_ago) else None,
        "series": [{"date": d.isoformat(), "sessions": int(s), "key_events": round(float(k), 1)}
                   for d, s, k in series_rows],
        "leads": await _leads_block(db, pid, period),
    }


# ── Métricas clave por tipo ──────────────────────────────────────────

# (clave, etiqueta, fuente, campo, unidad, mejor si baja)
_METRICS: dict[str, tuple[str, str, str, str, bool]] = {
    "clicks": ("Clics desde Google", "search", "clicks", "number", False),
    "impressions": ("Apariciones en Google", "search", "impressions", "number", False),
    "ctr": ("CTR en Google", "search", "ctr", "percent", False),
    "position": ("Posición media", "search", "position", "position", True),
    "sessions": ("Visitas a la web", "analytics", "sessions", "number", False),
    "key_events": ("Conversiones", "analytics", "key_events", "number", False),
    "conversion_rate": ("Tasa de conversión", "analytics", "conversion_rate", "percent", False),
    "ai_sessions": ("Visitas desde IA", "analytics", "ai_sessions", "number", False),
    "leads": ("Leads", "leads", "leads", "number", False),
    "brand_clicks": ("Clics de búsquedas de marca", "brand", "brand_clicks", "number", False),
    "generic_clicks": ("Clics de búsquedas genéricas", "brand", "generic_clicks", "number", False),
    "gbp_calls": ("Llamadas desde la ficha de Google", "business", "calls", "number", False),
    "gbp_directions": ("Cómo llegar desde la ficha", "business", "directions", "number", False),
    "gbp_website_clicks": ("Clics a la web desde la ficha", "business", "website_clicks", "number", False),
    "gbp_impressions": ("Vistas de la ficha de Google", "business", "impressions", "number", False),
}
KEY_METRICS: dict[str | None, list[str]] = {
    # Sin ficha enlazada, las de la ficha salen vacías y el informe mensual se las salta.
    "local": ["gbp_calls", "gbp_directions", "gbp_website_clicks", "gbp_impressions",
              "clicks", "generic_clicks", "brand_clicks", "sessions"],
    "leads": ["leads", "key_events", "conversion_rate", "sessions", "clicks", "generic_clicks"],
    "ecommerce": ["sessions", "key_events", "conversion_rate", "clicks", "impressions", "ai_sessions"],
    "content": ["clicks", "impressions", "ctr", "position", "sessions", "ai_sessions"],
    None: ["clicks", "impressions", "sessions", "key_events"],
}


def _value(block: dict, source: str, field: str, which: str) -> float | None:
    if source == "search":
        data = block["search"].get(which) if block["search"].get("status") == "ok" else None
    elif source == "analytics":
        data = block["analytics"].get(which) if block["analytics"].get("status") == "ok" else None
    elif source == "business":
        business = block.get("business_profile") or {}
        data = business.get(which) if business.get("status") == "ok" else None
    elif source == "leads":
        leads = block["analytics"].get("leads") if block["analytics"].get("status") == "ok" else None
        return leads.get(which) if leads else None
    else:  # brand: sólo el periodo actual (el detalle anterior no siempre existe)
        detail = block["search"].get("detail") or {}
        brand = detail.get("brand")
        return brand.get(field) if brand and which == "current" else None
    return data.get(field) if data else None


def key_metrics(profile: str | None, blocks: dict) -> list[dict]:
    out = []
    for key in KEY_METRICS.get(profile, KEY_METRICS[None]):
        label, source, field, unit, lower_is_better = _METRICS[key]
        value = _value(blocks, source, field, "current")
        previous = _value(blocks, source, field, "previous")
        year_ago = _value(blocks, source, field, "year_ago")
        if unit in ("percent", "position"):
            change = round(value - previous, 2) if value is not None and previous is not None else None
            yoy = round(value - year_ago, 2) if value is not None and year_ago is not None else None
        else:
            change, yoy = pct(value, previous), pct(value, year_ago)
        out.append({"key": key, "label": label, "source": source, "unit": unit,
                    "lower_is_better": lower_is_better, "value": value, "previous": previous,
                    "year_ago": year_ago, "change": change, "year_change": yoy,
                    "change_kind": "points" if unit in ("percent", "position") else "pct"})
    return out


async def summary(db, client: Client, *, preset: str = "28d", start: date | None = None,
                  end: date | None = None, today: date | None = None) -> dict:
    today = today or business_today()
    anchor = await data_anchor(db, client, today=today)
    period = resolve_period(preset, start, end, anchor=anchor, today=today)
    blocks = {
        "search": await search_block(db, client, period, today=today),
        "analytics": await analytics_block(db, client, period),
        # None: sin fichas enlazadas y sin tipo local (no se enseña nada).
        "business_profile": await gbp_metrics.business_block(db, client, period, covered=_covered),
    }
    return {
        "client_id": client.id,
        "profile": client.report_profile,
        "period": period.as_dict(),
        "key_metrics": key_metrics(client.report_profile, blocks),
        **blocks,
    }


# ── GA4 en vivo (canales, landings y ecommerce) ──────────────────────

LIVE_CACHE_SECONDS = 1800
_live_cache: dict[tuple, tuple[float, dict]] = {}
_LIVE_CACHE_MAX = 128


def clear_live_cache() -> None:
    _live_cache.clear()


def _ranges_body(period: Period) -> list[dict]:
    return [
        {"startDate": period.current.start.isoformat(), "endDate": period.current.end.isoformat(),
         "name": "current"},
        {"startDate": period.previous.start.isoformat(), "endDate": period.previous.end.isoformat(),
         "name": "previous"},
    ]


def _by_range(result: dict, metrics: list[str], dims: int) -> dict[str, dict[tuple, dict]]:
    """{rango: {(dimensiones...): {métrica: valor}}}. Con dos rangos GA4 añade `dateRange` al final."""
    out: dict[str, dict[tuple, dict]] = {"current": {}, "previous": {}}
    for row in result.get("rows", []):
        values = [d.get("value") for d in row.get("dimensionValues", [])]
        key, range_name = tuple(values[:dims]), (values[dims] if len(values) > dims else "current")
        out.setdefault(range_name, {})[key] = ga4_live._metric_values(row, metrics)
    return out


async def live_analytics(db, client: Client, *, preset: str = "28d", start: date | None = None,
                         end: date | None = None, today: date | None = None, list_fn=None) -> dict:
    today = today or business_today()
    anchor = await data_anchor(db, client, today=today)
    period = resolve_period(preset, start, end, anchor=anchor, today=today)
    pid = ga4_service.normalize_property(client.ga4_property_id)
    key = (client.id, pid, client.report_profile, period.current, period.previous)
    hit = _live_cache.get(key)
    if hit and time.monotonic() - hit[0] < LIVE_CACHE_SECONDS:
        return hit[1]

    kwargs = {"list_fn": list_fn} if list_fn else {}
    prop = ga4_live.pick_property(await ga4_live.client_property(db, client, **kwargs), None)
    ranges = _ranges_body(period)
    channel_metrics = ["sessions", "keyEvents", "engagementRate"]
    landing_metrics = ["sessions", "keyEvents"]
    bodies = [
        {"dateRanges": ranges, "dimensions": [{"name": "sessionDefaultChannelGroup"}],
         "metrics": [{"name": m} for m in channel_metrics], "limit": 50, "keepEmptyRows": False},
        {"dateRanges": ranges[:1], "dimensions": [{"name": "landingPage"}],
         "metrics": [{"name": m} for m in landing_metrics], "limit": TOP_ROWS, "keepEmptyRows": False,
         "orderBys": [{"metric": {"metricName": "sessions"}, "desc": True}]},
    ]
    ecommerce_metrics = ["ecommercePurchases", "purchaseRevenue"]
    if client.report_profile == "ecommerce":
        bodies.append({"dateRanges": ranges, "metrics": [{"name": m} for m in ecommerce_metrics],
                       "keepEmptyRows": False})
    try:
        results = await asyncio.gather(*(ga4_live.run_report(prop, body) for body in bodies))
    except Exception as exc:  # noqa: BLE001 — se traduce a un error con código
        raise ga4_live.property_error(exc, prop.property_id) from exc

    channels_raw = _by_range(results[0], channel_metrics, 1)
    names = sorted(set(channels_raw["current"]) | set(channels_raw.get("previous", {})),
                   key=lambda k: -channels_raw["current"].get(k, {}).get("sessions", 0))
    channels = []
    for name in names:
        cur = channels_raw["current"].get(name, {})
        prev = channels_raw.get("previous", {}).get(name, {})
        channels.append({
            "channel": name[0] or "(sin canal)",
            "sessions": cur.get("sessions", 0),
            "key_events": cur.get("keyEvents", 0),
            "engagement_rate": round(cur["engagementRate"] * 100, 1) if "engagementRate" in cur else None,
            "previous_sessions": prev.get("sessions", 0),
            "sessions_change_pct": pct(cur.get("sessions", 0), prev.get("sessions", 0)),
        })
    landings = [{"landing_page": k[0] or "(sin página)", "sessions": v.get("sessions", 0),
                 "key_events": v.get("keyEvents", 0)}
                for k, v in _by_range(results[1], landing_metrics, 1)["current"].items()]
    landings.sort(key=lambda r: -r["sessions"])
    ecommerce = None
    if client.report_profile == "ecommerce":
        raw = _by_range(results[2], ecommerce_metrics, 0)
        cur = raw["current"].get((), {})
        prev = raw.get("previous", {}).get((), {})
        ecommerce = {
            "purchases": cur.get("ecommercePurchases", 0),
            "revenue": round(float(cur.get("purchaseRevenue", 0)), 2),
            "previous_purchases": prev.get("ecommercePurchases", 0),
            "previous_revenue": round(float(prev.get("purchaseRevenue", 0)), 2),
            "purchases_change_pct": pct(cur.get("ecommercePurchases", 0), prev.get("ecommercePurchases", 0)),
            "revenue_change_pct": pct(cur.get("purchaseRevenue", 0), prev.get("purchaseRevenue", 0)),
        }
    organic = next((c for c in channels if c["channel"] == "Organic Search"), None)
    payload = {
        "status": "ok",
        "property_id": prop.property_id,
        "period": period.as_dict(),
        "channels": channels,
        "landings": landings[:TOP_ROWS],
        "organic": {"sessions": organic["sessions"], "key_events": organic["key_events"]} if organic else None,
        "ecommerce": ecommerce,
    }
    if len(_live_cache) >= _LIVE_CACHE_MAX:
        _live_cache.clear()
    _live_cache[key] = (time.monotonic(), payload)
    return payload
