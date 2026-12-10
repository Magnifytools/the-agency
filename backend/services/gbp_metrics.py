"""Bloque «Ficha de Google Business» de la pestaña Métricas (lee sólo lo importado).

Suma las fichas enlazadas al cliente (`client_gbp_locations`) en el periodo, el
anterior y el del año anterior (mismas reglas que Search Console y GA4: un
periodo sin datos importados enteros es `null`, nunca cero). Las búsquedas son
mensuales: se enseña el último mes guardado que acaba dentro del periodo.
"""
from __future__ import annotations

from datetime import date

from sqlalchemy import func, select

from backend.db.models import ClientGbpLocation, GbpDaily, GbpKeywordMonthly, GbpLocationSync

TOP_KEYWORDS = 10
_IMPRESSIONS = ("impressions_search_mobile", "impressions_search_desktop",
                "impressions_maps_mobile", "impressions_maps_desktop")
_SUMMED = (*_IMPRESSIONS, "call_clicks", "direction_requests", "website_clicks", "conversations",
           "bookings", "food_orders", "food_menu_clicks")


async def linked_locations(db, client_id: int) -> list[ClientGbpLocation]:
    return list((await db.scalars(
        select(ClientGbpLocation).where(ClientGbpLocation.client_id == client_id)
        .order_by(ClientGbpLocation.linked_at, ClientGbpLocation.location_name)
    )).all())


async def last_data_date(db, client_id: int) -> date | None:
    """El menor último día con datos de sus fichas importadas (para `data_anchor`)."""
    return await db.scalar(
        select(func.min(GbpLocationSync.last_data_date))
        .join(ClientGbpLocation, ClientGbpLocation.location_name == GbpLocationSync.location_name)
        .where(ClientGbpLocation.client_id == client_id, GbpLocationSync.backfilled_at.isnot(None))
    )


def _shape(row: dict) -> dict:
    search = row["impressions_search_mobile"] + row["impressions_search_desktop"]
    maps = row["impressions_maps_mobile"] + row["impressions_maps_desktop"]
    calls, directions, website = row["call_clicks"], row["direction_requests"], row["website_clicks"]
    return {
        "impressions": search + maps,
        "impressions_search": search,
        "impressions_maps": maps,
        "impressions_mobile": row["impressions_search_mobile"] + row["impressions_maps_mobile"],
        "calls": calls,
        "directions": directions,
        "website_clicks": website,
        "conversations": row["conversations"],
        "bookings": row["bookings"],
        "food_orders": row["food_orders"],
        "food_menu_clicks": row["food_menu_clicks"],
        # Lo que hace alguien que ya quiere ir: llamar, ir o entrar en la web.
        "actions": calls + directions + website,
    }


async def _totals(db, locations: list[str], start: date, end: date) -> dict:
    values = (await db.execute(select(
        *(func.coalesce(func.sum(getattr(GbpDaily, c)), 0) for c in _SUMMED)
    ).where(GbpDaily.location_name.in_(locations), GbpDaily.date >= start, GbpDaily.date <= end))).one()
    return _shape({c: int(v) for c, v in zip(_SUMMED, values, strict=True)})


async def _keywords(db, locations: list[str], month: date) -> list[dict]:
    rows = (await db.execute(
        select(GbpKeywordMonthly.keyword, func.sum(GbpKeywordMonthly.impressions),
               func.max(GbpKeywordMonthly.threshold))
        .where(GbpKeywordMonthly.location_name.in_(locations), GbpKeywordMonthly.month == month)
        .group_by(GbpKeywordMonthly.keyword)
    )).all()
    return [{"keyword": k, "impressions": int(i) if i is not None else None,
             "threshold": int(t) if t is not None and i is None else None} for k, i, t in rows]


async def _keyword_block(db, locations: list[str], end: date) -> dict | None:
    """El último mes guardado que acaba dentro del periodo, con el mes anterior al lado."""
    month = await db.scalar(
        select(func.max(GbpKeywordMonthly.month))
        .where(GbpKeywordMonthly.location_name.in_(locations),
               GbpKeywordMonthly.month <= end.replace(day=1)))
    if month is None:
        return None
    current = await _keywords(db, locations, month)
    index = month.year * 12 + month.month - 2
    previous_month = date(index // 12, index % 12 + 1, 1)
    previous = {r["keyword"]: r for r in await _keywords(db, locations, previous_month)}
    current.sort(key=lambda r: (-(r["impressions"] if r["impressions"] is not None else 0),
                                -(r["threshold"] or 0), r["keyword"]))
    return {
        "month": month.isoformat(),
        "total": len(current),
        "rows": [
            {**r, "previous": (previous[r["keyword"]]["impressions"] if r["keyword"] in previous else None)}
            for r in current[:TOP_KEYWORDS]
        ],
        "has_previous": bool(previous),
    }


async def business_block(db, client, period, *, covered) -> dict | None:
    """`covered(first, last, range)`: la regla de `client_metrics` para comparar."""
    locations = await linked_locations(db, client.id)
    if not locations:
        return {"status": "not_linked"} if client.report_profile == "local" else None
    names = [loc.location_name for loc in locations]
    states = {s.location_name: s for s in (await db.scalars(
        select(GbpLocationSync).where(GbpLocationSync.location_name.in_(names)))).all()}
    ready = [n for n in names if states.get(n) and states[n].backfilled_at]
    meta = [{"location_name": loc.location_name, "title": loc.title, "address": loc.address,
             "error_code": states[loc.location_name].error_code if loc.location_name in states else None}
            for loc in locations]
    if not ready:
        return {"status": "not_synced", "locations": meta}
    first = await db.scalar(select(func.min(GbpDaily.date)).where(GbpDaily.location_name.in_(ready)))
    last = min(states[n].last_data_date for n in ready if states[n].last_data_date) \
        if any(states[n].last_data_date for n in ready) else None
    cur = period.current
    series = (await db.execute(
        select(GbpDaily.date, *(func.sum(getattr(GbpDaily, c)) for c in _SUMMED))
        .where(GbpDaily.location_name.in_(ready), GbpDaily.date >= cur.start, GbpDaily.date <= cur.end)
        .group_by(GbpDaily.date).order_by(GbpDaily.date)
    )).all()
    by_location = []
    if len(ready) > 1:
        for n in ready:
            totals = await _totals(db, [n], cur.start, cur.end)
            title = next((m["title"] for m in meta if m["location_name"] == n), None)
            by_location.append({"location_name": n, "title": title, "impressions": totals["impressions"],
                                "actions": totals["actions"]})
    return {
        "status": "ok",
        "locations": meta,
        "pending_locations": len(names) - len(ready),
        "last_data_date": last.isoformat() if last else None,
        "complete": last is not None and last >= cur.end,
        "current": await _totals(db, ready, cur.start, cur.end),
        "previous": await _totals(db, ready, period.previous.start, period.previous.end)
        if covered(first, last, period.previous) else None,
        "year_ago": await _totals(db, ready, period.year_ago.start, period.year_ago.end)
        if covered(first, last, period.year_ago) else None,
        "series": [
            {"date": d.isoformat(), **{k: v for k, v in _shape(
                {c: int(x or 0) for c, x in zip(_SUMMED, rest, strict=True)}).items()
                if k in ("impressions", "actions", "calls", "directions", "website_clicks")}}
            for d, *rest in series
        ],
        "by_location": by_location,
        "keywords": await _keyword_block(db, ready, cur.end),
    }
