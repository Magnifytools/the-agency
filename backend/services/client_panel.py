"""Panel de clientes: el tráfico de Google de toda la cartera de un vistazo.

Una tarjeta por cliente (cifras, comparación con el periodo anterior y serie
diaria) y la suma de todas las webs. Lee SÓLO los totales diarios que ya importa
el job ``gsc`` (``gsc_daily``): ni una llamada a Google ni el detalle por
consulta o página.

La ventana de cada web es la compartida (``seo_window``): con 28 días, la misma
cifra que la cartera, la lista, Control SEO y la incidencia de caída. El estado
del cliente (Actuar, Vigilar…) no se calcula aquí: es ``client_status``.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta
from typing import Iterable
from urllib.parse import urlsplit

from sqlalchemy import and_, select

from backend.db.models import Client, GscDaily, GscSiteSync
from backend.services.gsc_service import normalize_site_url
from backend.services.seo_control import SeoWindow, seo_window
from backend.services.seo_traffic import is_outdated, seo_traffic
from backend.services.temporal import business_today

PERIOD_DAYS = (7, 28, 90)
# Una web cuyo último dato es más viejo que esto frente a la más reciente está
# parada: se enseña con su fecha, pero no entra en la suma (la haría caer).
STALE_DAYS = 7

Day = tuple[int, int, float]  # clics, impresiones, posición × impresiones
_NO_DATA: Day = (0, 0, 0.0)


def _figures(daily: dict[date, Day], window: SeoWindow) -> dict:
    """Cifras de la ventana, su comparación y la serie. Un día sin fila es un cero."""
    offsets = range(window.days)
    current = [daily.get(window.start + timedelta(days=i), _NO_DATA) for i in offsets]
    previous = [daily.get(window.previous_start + timedelta(days=i), _NO_DATA) for i in offsets]

    def totals(rows: list[Day]) -> tuple[int, int, float | None, float | None]:
        clicks, impressions = sum(r[0] for r in rows), sum(r[1] for r in rows)
        if not impressions:
            return clicks, impressions, None, None
        return clicks, impressions, clicks / impressions, sum(r[2] for r in rows) / impressions

    clicks, impressions, ctr, position = totals(current)
    clicks_prev, impressions_prev, ctr_prev, position_prev = totals(previous)
    traffic = seo_traffic(clicks, clicks_prev, impressions, impressions_prev, window.end)
    return {
        "start": window.start.isoformat(),
        "as_of": window.end.isoformat(),
        "clicks": clicks,
        "clicks_previous": clicks_prev,
        "clicks_change_pct": traffic.clicks_change_pct,
        "impressions": impressions,
        "impressions_change_pct": traffic.impressions_change_pct,
        "ctr": round(ctr, 4) if ctr is not None else None,
        # Puntos porcentuales; en posición, negativo = mejora (más arriba).
        "ctr_change": round((ctr - ctr_prev) * 100, 2) if ctr is not None and ctr_prev is not None else None,
        "position": round(position, 1) if position is not None else None,
        "position_change": (round(position - position_prev, 1)
                            if position is not None and position_prev is not None else None),
        "trend": traffic.trend,
        "better_days": sum(1 for now, before in zip(current, previous) if now[0] > before[0]),
        "clicks_series": [r[0] for r in current],
        "impressions_series": [r[1] for r in current],
    }


def _covers(wide: str, narrow: str) -> bool:
    """¿Los clics de ``narrow`` ya están dentro de los de ``wide``?

    Una propiedad de dominio incluye sus subdominios y todas sus URLs; una de
    prefijo, las que empiezan por ella.
    """
    if wide == narrow:
        return False
    if not wide.startswith("sc-domain:"):
        return narrow.startswith(wide)
    domain = wide.removeprefix("sc-domain:").lower()
    host = (narrow.removeprefix("sc-domain:") if narrow.startswith("sc-domain:")
            else urlsplit(narrow).hostname or "").lower()
    return host == domain or host.endswith(f".{domain}")


async def _load(db, sites: set[str], days: int) -> tuple[dict[str, date], dict[str, dict[date, Day]]]:
    """Último día con datos y totales diarios de cada propiedad ya importada."""
    if not sites:
        return {}, {}
    # La suma acaba, como mucho, STALE_DAYS antes que la web más reciente: hacen
    # falta esos días de más por detrás de su ventana anterior.
    back = 2 * days - 1 + STALE_DAYS
    rows = (await db.execute(
        select(GscSiteSync.site_url, GscSiteSync.last_data_date,
               GscDaily.date, GscDaily.clicks, GscDaily.impressions, GscDaily.position)
        .select_from(GscSiteSync)
        .outerjoin(GscDaily, and_(
            GscDaily.site_url == GscSiteSync.site_url,
            GscDaily.date >= GscSiteSync.last_data_date - back,
            GscDaily.date <= GscSiteSync.last_data_date,
        ))
        .where(GscSiteSync.site_url.in_(sites), GscSiteSync.backfilled_at.isnot(None),
               GscSiteSync.last_data_date.isnot(None))
    )).all()
    ends: dict[str, date] = {}
    daily: dict[str, dict[date, Day]] = defaultdict(dict)
    for site, end, day, clicks, impressions, position in rows:
        ends[site] = end
        if day is not None:
            daily[site][day] = (clicks, impressions, position * impressions)
    return ends, daily


async def search_panel(db, clients: Iterable[Client], *, days: int = 28, today: date | None = None) -> dict:
    """Tráfico de cada cliente y la suma de sus webs en los últimos ``days`` días."""
    today = today or business_today()
    clients = list(clients)
    sites = {c.id: normalize_site_url(c.gsc_url) for c in clients}
    ends, daily = await _load(db, {s for s in sites.values() if s}, days)

    newest = max(ends.values(), default=None)
    fresh = {site for site, end in ends.items() if newest and (newest - end).days <= STALE_DAYS}

    items = []
    for client in clients:
        site = sites[client.id]
        end = ends.get(site) if site else None
        items.append({
            "client_id": client.id,
            "site_url": site,
            "website": client.website,
            "stale": bool(end) and (site not in fresh or is_outdated(end, today)),
            # None con propiedad = aún sin importar; sin propiedad, no hay nada que enseñar.
            "search": _figures(daily[site], seo_window(end, days)) if end else None,
        })

    total = None
    if fresh:
        # Cada clic suma una vez: ni la web que comparten dos clientes ni la propiedad
        # que ya está dentro de otra (dominio y subcarpeta). Todas acaban el mismo día.
        summable = {site for site in fresh if not any(_covers(other, site) for other in fresh)}
        end = min(ends[site] for site in summable)
        summed: dict[date, Day] = {}
        for site in summable:
            for day, row in daily[site].items():
                base = summed.get(day, _NO_DATA)
                summed[day] = (base[0] + row[0], base[1] + row[1], base[2] + row[2])
        total = {**_figures(summed, seo_window(end, days)), "sites": len(summable), "stale": is_outdated(end, today)}
    return {"days": days, "total": total, "items": items}
