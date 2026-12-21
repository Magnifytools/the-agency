"""Cronograma de causas de un cliente (Control SEO → Cronograma).

Una sola lectura con todo lo que hace falta para pintar, en el mismo eje de
fechas, los clics diarios de Google y lo que pasó: secciones o grupos de URL
por día (para su estado semanal), updates e incidencias de Google, caídas de
la web, cambios detectados por la vigilancia, robots.txt, tareas cerradas con
URL y las notas del equipo (con su fila y su certeza).

Reglas:
- Clics e impresiones de `gsc_daily` (sólo datos finales), hasta 16 meses.
- Secciones y grupos de `gsc_page_daily`: sólo los 120 días del detalle. Se
  devuelven por día; el estado (hundido, a medias, normal, por encima) lo decide
  el navegador (`lib/seo-timeline.ts`) porque depende del tramo de caída que
  se marca allí.
- Cada fila de sucesos sólo si quien mira lee su fuente (`web`, `tasks`), como
  «Qué ha pasado». Las fechas de los sucesos van en hora de la agencia.
- Nada de esto va a la IA ni al MCP (detalle guardado de Search Console).
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta

from sqlalchemy import select, text

from backend.config import settings
from backend.db.models import Client, GscDetailSync, GscSiteSync, SeoAnnotation, User
from backend.services import google_search_status
from backend.services.dashboard_access import has_module_read
from backend.services.gsc_service import normalize_site_url
from backend.services.seo_control import (
    PageGroupMatcher, PageGroupTimeout, UNGROUPED, _cached, load_source, section_of,
)

MAX_DAYS = 486  # 16 meses, como el histórico de Search Console
PERIOD_MONTHS = (3, 6, 12, 16)
DEFAULT_MONTHS = 6
TOP_SEGMENTS = 8
EVENT_LIMIT = 300

NOTE_LANES = ("web", "tecnico", "contenido", "servidor", "otros")
CERTAINTIES = ("confirmed", "suspected", "since_unknown")

# Campo del cambio detectado → (fila del cronograma, nombre de la sub-fila).
CHANGE_ROWS = {
    "robots": ("tecnico", "Indexación (robots / noindex)"),
    "canonical": ("tecnico", "Canonical"),
    "hreflang": ("tecnico", "Hreflang"),
    "status_code": ("tecnico", "Códigos de respuesta"),
    "title": ("tecnico", "Títulos y encabezados"),
    "meta_description": ("tecnico", "Títulos y encabezados"),
    "h1": ("tecnico", "Títulos y encabezados"),
    "schema_types": ("tecnico", "Datos estructurados"),
    "text": ("contenido", "Contenido de las páginas"),
    "internal_links": ("contenido", "Enlaces"),
    "external_links": ("contenido", "Enlaces"),
}


def period_range(end: date, months: int) -> tuple[date, date]:
    """`months` meses hasta `end` (incluido), sin pasar de 16 meses."""
    days = min(MAX_DAYS, round(months * 30.4375))
    return end - timedelta(days=days - 1), end


# ── Lecturas ─────────────────────────────────────────────────────────

_DAILY_SQL = text("""
    SELECT date, clicks, impressions FROM gsc_daily
    WHERE site_url = :site AND date >= :start AND date <= :end
    ORDER BY date
""")

_PAGES_SQL = text("""
    SELECT page, SUM(clicks) AS clicks FROM gsc_page_daily
    WHERE site_url = :site AND date >= :start AND date <= :end AND clicks > 0
    GROUP BY page
""")

# Clics por (sección o grupo, día): el reparto de páginas viaja como dos
# listas paralelas y se agrega en SQL, así Python sólo ve las páginas distintas.
_SEGMENT_DAYS_SQL = text("""
    WITH m AS (
        SELECT * FROM unnest(CAST(:pages AS text[]), CAST(:sections AS text[]), CAST(:groups AS text[]))
            AS m(page, section, grp)
    )
    SELECT 'section' AS kind, m.section AS key, d.date, SUM(d.clicks) AS clicks
    FROM gsc_page_daily d JOIN m ON m.page = d.page
    WHERE d.site_url = :site AND d.date >= :start AND d.date <= :end AND d.clicks > 0
    GROUP BY m.section, d.date
    UNION ALL
    SELECT 'group' AS kind, m.grp AS key, d.date, SUM(d.clicks) AS clicks
    FROM gsc_page_daily d JOIN m ON m.page = d.page
    WHERE d.site_url = :site AND d.date >= :start AND d.date <= :end AND d.clicks > 0
      AND m.grp IS NOT NULL
    GROUP BY m.grp, d.date
""")

_DETAIL_START_SQL = text("SELECT MIN(date) FROM gsc_page_daily WHERE site_url = :site")

_OUTAGES_SQL = text("""
    SELECT o.id, o.kind, t.url, t.label,
           CAST(o.started_at AT TIME ZONE :tz AS date) AS start,
           CAST(COALESCE(o.ended_at, now()) AT TIME ZONE :tz AS date) AS finish,
           o.ended_at IS NULL AS open
    FROM web_outages o JOIN web_uptime_targets t ON t.id = o.target_id
    WHERE t.client_id = :client
      AND CAST(o.started_at AT TIME ZONE :tz AS date) <= :end
      AND CAST(COALESCE(o.ended_at, now()) AT TIME ZONE :tz AS date) >= :start
    ORDER BY o.started_at
    LIMIT :limit
""")

_CHANGES_SQL = text("""
    SELECT CAST(c.detected_at AT TIME ZONE :tz AS date) AS day, i.field,
           COUNT(DISTINCT c.watch_id) AS urls,
           MAX(CASE WHEN i.severity = 'critical' THEN 1 ELSE 0 END) AS critical,
           (ARRAY_AGG(CAST(c.id AS text) ORDER BY c.detected_at))[1] AS first_change,
           (ARRAY_AGG(COALESCE(w.label, w.url) ORDER BY c.detected_at))[1] AS first_url
    FROM web_change_items i
    JOIN web_changes c ON c.id = i.change_id
    JOIN web_watches w ON w.id = c.watch_id
    WHERE c.client_id = :client AND i.severity IN ('critical', 'warning')
      AND i.field = ANY(CAST(:fields AS text[]))
      AND CAST(c.detected_at AT TIME ZONE :tz AS date) >= :start
      AND CAST(c.detected_at AT TIME ZONE :tz AS date) <= :end
    GROUP BY day, i.field
    ORDER BY day
    LIMIT :limit
""")

_ROBOTS_SQL = text("""
    SELECT origin, CAST(robots_changed_at AT TIME ZONE :tz AS date) AS day, robots_blocks_all
    FROM web_robots_state
    WHERE client_id = :client AND robots_changed_at IS NOT NULL
      AND CAST(robots_changed_at AT TIME ZONE :tz AS date) >= :start
      AND CAST(robots_changed_at AT TIME ZONE :tz AS date) <= :end
""")

# Tareas: `completed_at` se guarda en UTC sin zona.
_TASKS_SQL = text("""
    SELECT id, title, CAST((completed_at AT TIME ZONE 'UTC') AT TIME ZONE :tz AS date) AS day
    FROM tasks
    WHERE client_id = :client AND completed_at IS NOT NULL
      AND link_url IS NOT NULL AND link_url <> ''
      AND CAST((completed_at AT TIME ZONE 'UTC') AT TIME ZONE :tz AS date) >= :start
      AND CAST((completed_at AT TIME ZONE 'UTC') AT TIME ZONE :tz AS date) <= :end
    ORDER BY completed_at
    LIMIT :limit
""")


def _dense(start: date, end: date, values: dict[date, int]) -> list[int]:
    return [values.get(start + timedelta(days=i), 0) for i in range((end - start).days + 1)]


async def _segments(db, site: str, groups_config: list | None, start: date, end: date, version: tuple) -> dict:
    """Clics diarios de las secciones (y grupos) con más clics, dentro del detalle."""
    async def compute():
        pages = {row.page: int(row.clicks) for row in (await db.execute(
            _PAGES_SQL, {"site": site, "start": start, "end": end})).all()}
        matcher = PageGroupMatcher(groups_config, site) if groups_config else None
        group_of: dict[str, str] = {}
        groups_error = None
        if matcher is not None:
            try:
                group_of = matcher.assign(list(pages))
            except PageGroupTimeout:
                groups_error = "timeout"
                group_of = {}
        page_list = list(pages)
        section_labels: dict[str, str] = {}
        sections: list[str] = []
        for page in page_list:
            key, label = section_of(page, site)
            section_labels[key] = label
            sections.append(key)
        groups = [group_of.get(page) if group_of.get(page) != UNGROUPED else None for page in page_list]
        rows = (await db.execute(_SEGMENT_DAYS_SQL, {
            "site": site, "start": start, "end": end,
            "pages": page_list, "sections": sections, "groups": groups,
        })).all() if page_list else []
        by_key: dict[tuple[str, str], dict[date, int]] = defaultdict(dict)
        for row in rows:
            by_key[(row.kind, row.key)][row.date] = int(row.clicks)

        def pack(kind: str, labels: dict[str, str], order: list[str] | None) -> list[dict]:
            items = []
            for (k, key), days in by_key.items():
                if k != kind:
                    continue
                items.append({"key": key, "label": labels.get(key, key), "total_clicks": sum(days.values()),
                              "clicks": _dense(start, end, days)})
            if order is not None:
                rank = {name: i for i, name in enumerate(order)}
                items.sort(key=lambda item: rank.get(item["key"], len(rank)))
                return items
            items.sort(key=lambda item: -item["total_clicks"])
            return items[:TOP_SEGMENTS]

        return {
            "sections": pack("section", section_labels, None),
            "groups": pack("group", {}, matcher.names if matcher else None) if matcher else [],
            "groups_error": groups_error,
        }
    key_groups = repr(groups_config or [])
    return await _cached(("timeline-segments", site, start, end, key_groups, version), compute)


def _note(row: SeoAnnotation, author: str | None) -> dict:
    return {
        "lane": row.lane or "web", "row": None, "kind": "manual", "id": row.id,
        "date": row.date.isoformat(), "end_date": row.end_date.isoformat() if row.end_date else None,
        "title": row.text, "author": author, "href": None, "certainty": row.certainty or "confirmed",
        "severity": None, "count": None,
    }


def _event(lane: str, row: str | None, kind: str, *, id, day: date, end: date | None, title: str,
           href: str | None, severity: str | None = None, count: int | None = None) -> dict:
    return {
        "lane": lane, "row": row, "kind": kind, "id": id, "date": day.isoformat(),
        "end_date": end.isoformat() if end and end != day else None, "title": title, "author": None,
        "href": href, "certainty": "confirmed", "severity": severity, "count": count,
    }


async def _events(db, client: Client, user: User, start: date, end: date) -> tuple[list[dict], bool, dict, bool]:
    tz = settings.AGENCY_TIMEZONE
    params = {"client": client.id, "start": start, "end": end, "tz": tz, "limit": EVENT_LIMIT}
    events: list[dict] = []
    truncated = False

    async def rows(sql, extra=None):
        nonlocal truncated
        found = (await db.execute(sql, {**params, **(extra or {})})).all()
        truncated = truncated or len(found) >= EVENT_LIMIT
        return found

    notes = (await db.execute(
        select(SeoAnnotation, User.full_name)
        .outerjoin(User, User.id == SeoAnnotation.created_by)
        .where(SeoAnnotation.client_id == client.id, SeoAnnotation.date <= end,
               ((SeoAnnotation.end_date.is_(None)) & (SeoAnnotation.date >= start))
               | (SeoAnnotation.end_date >= start))
        .order_by(SeoAnnotation.date, SeoAnnotation.id)
        .limit(EVENT_LIMIT)
    )).all()
    truncated = len(notes) >= EVENT_LIMIT
    events += [_note(row, author) for row, author in notes]

    google, google_available = await google_search_status.google_events(start, end)
    for e in google:
        is_update = e.kind_label == google_search_status.SERVICE_LABELS["Ranking"]
        events.append(_event("google", "Updates" if is_update else "Incidencias", "google", id=None,
                             day=e.start, end=e.end, title=e.title, href=e.url,
                             severity="update" if is_update else "incident"))

    sources = {"web": has_module_read(user, "web"), "tasks": has_module_read(user, "tasks")}
    if sources["web"]:
        for row in await rows(_OUTAGES_SQL):
            what = "La web no respondía" if row.kind == "down" else "Bloqueaba nuestras comprobaciones"
            events.append(_event("servidor", "Disponibilidad", "outage", id=row.id, day=row.start, end=row.finish,
                                 title=f"{what}: {row.label or row.url}" + (" (sigue)" if row.open else ""),
                                 href=f"/clients/{client.id}?tab=web",
                                 severity="critical" if row.kind == "down" else "warning"))
        for row in await rows(_CHANGES_SQL, {"fields": list(CHANGE_ROWS)}):
            lane, label = CHANGE_ROWS[row.field]
            urls = int(row.urls)
            title = f"{label}: {row.first_url}" if urls == 1 else f"{label}: {urls} URLs"
            events.append(_event(lane, label, "web_change", id=row.first_change, day=row.day, end=None,
                                 title=title, href=f"/web/cambios/{row.first_change}" if urls == 1
                                 else f"/web/cambios?cliente={client.id}&estado=todo",
                                 severity="critical" if row.critical else "warning", count=urls))
        for row in await rows(_ROBOTS_SQL):
            title = "robots.txt bloquea toda la web" if row.robots_blocks_all else "Cambio en robots.txt"
            events.append(_event("tecnico", "Indexación (robots / noindex)", "robots", id=row.origin,
                                 day=row.day, end=None, title=f"{title} ({row.origin})",
                                 href=f"/clients/{client.id}?tab=web",
                                 severity="critical" if row.robots_blocks_all else "warning"))
    if sources["tasks"]:
        for row in await rows(_TASKS_SQL):
            events.append(_event("tareas", "Tareas cerradas", "task", id=row.id, day=row.day, end=None,
                                 title=row.title, href=f"/tasks?task={row.id}"))

    events.sort(key=lambda item: (item["date"], item["lane"], item["kind"]))
    return events, google_available, sources, truncated


async def timeline(db, client: Client, user: User, *, months: int | None = None,
                   start: date | None = None, end: date | None = None) -> dict:
    site = normalize_site_url(client.gsc_url)
    sync = await db.get(GscSiteSync, site) if site else None
    if not site or not sync or not sync.backfilled_at or not sync.last_data_date:
        source = await load_source(db, client)
        status = source.status if source.status != "ok" else "not_synced"
        return {"status": status, "site_url": site, "error_code": source.error_code}

    data_end = sync.last_data_date
    if start is None or end is None:
        start, end = period_range(data_end, months or DEFAULT_MONTHS)
    end = min(end, data_end)
    if start > end:
        start = end
    if (end - start).days + 1 > MAX_DAYS:
        start = end - timedelta(days=MAX_DAYS - 1)

    daily = (await db.execute(_DAILY_SQL, {"site": site, "start": start, "end": end})).all()
    daily_rows = [{"date": row.date.isoformat(), "clicks": int(row.clicks), "impressions": int(row.impressions)}
                  for row in daily]

    detail = await db.get(GscDetailSync, site)
    segments = {"sections": [], "groups": [], "groups_error": None}
    detail_range = None
    if detail and detail.backfilled_at and detail.last_data_date:
        first = await db.scalar(_DETAIL_START_SQL, {"site": site})
        if first:
            seg_start, seg_end = max(start, first), min(end, detail.last_data_date)
            if seg_start <= seg_end:
                detail_range = {"start": seg_start.isoformat(), "end": seg_end.isoformat()}
                version = (detail.last_synced_at, detail.last_data_date)
                segments = await _segments(db, site, client.seo_page_groups or [], seg_start, seg_end, version)

    events, google_available, sources, truncated = await _events(db, client, user, start, end)
    return {
        "status": "ok", "site_url": site,
        "range": {"start": start.isoformat(), "end": end.isoformat()},
        "data_end": data_end.isoformat(),
        "daily": daily_rows,
        "detail": detail_range,
        "sections": segments["sections"],
        "groups": segments["groups"],
        "groups_error": segments["groups_error"],
        "has_groups": bool(client.seo_page_groups),
        "events": events,
        "truncated": truncated,
        "google_available": google_available,
        "sources": sources,
    }
