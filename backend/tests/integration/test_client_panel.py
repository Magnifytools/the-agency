"""Panel de clientes: tráfico de cada cliente y la suma de la cartera, contra Postgres real."""
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest

from backend.db.models import Client, ClientStatus, GscDaily, GscSiteSync
from backend.services.client_panel import _covers, search_panel as _search_panel
from backend.services.client_status import Viewer, portfolio

LAST = date(2026, 12, 21)
TODAY = date(2026, 12, 24)


async def search_panel(db, clients, **kw):
    return await _search_panel(db, clients, **{"today": TODAY, **kw})


async def _client(db, name="Cliente", **fields):
    client = Client(name=name, status=fields.pop("status", ClientStatus.active), **fields)
    db.add(client)
    await db.flush()
    return client


async def _site(db, days, *, last=LAST, backfilled=True):
    """Propiedad con ``days`` = {días antes del último: (clics, impresiones, posición)}."""
    site = f"sc-domain:{uuid4().hex[:12]}.es"
    db.add(GscSiteSync(site_url=site, backfilled_at=datetime.now(UTC) if backfilled else None, last_data_date=last))
    db.add_all([GscDaily(site_url=site, date=last - timedelta(days=ago), clicks=c, impressions=i, position=p)
                for ago, (c, i, p) in days.items()])
    await db.flush()
    return site


async def test_figures_series_and_comparison(db_session):
    # Actual: hoy y hace 27 días. Anterior: hace 28 (compara con «hoy − 0») y 55. Hace 56, fuera.
    site = await _site(db_session, {0: (30, 100, 2.0), 27: (10, 300, 6.0), 28: (20, 100, 8.0),
                                    55: (30, 100, 8.0), 56: (999, 999, 1.0)})
    client = await _client(db_session, gsc_url=site, website="https://demo.es")

    panel = await search_panel(db_session, [client])
    item = panel["items"][0]
    search = item["search"]

    assert (item["client_id"], item["site_url"], item["website"], item["stale"]) == (client.id, site, "https://demo.es", False)
    assert (search["clicks"], search["clicks_previous"], search["clicks_change_pct"]) == (40, 50, -20.0)
    assert (search["impressions"], search["impressions_change_pct"]) == (400, 100.0)
    assert (search["ctr"], search["ctr_change"]) == (0.1, -15.0)
    # Ponderada por impresiones: (2×100 + 6×300) / 400 = 5; antes 8 → mejora 3.
    assert (search["position"], search["position_change"]) == (5.0, -3.0)
    assert (search["start"], search["as_of"]) == ("2026-11-24", "2026-12-21")
    assert len(search["clicks_series"]) == len(search["impressions_series"]) == 28
    assert (search["clicks_series"][0], search["clicks_series"][1], search["clicks_series"][-1]) == (10, 0, 30)
    # Día a día frente al mismo día del periodo anterior: 10 < 30 y 30 > 20.
    assert search["better_days"] == 1


async def test_same_figure_as_the_client_status(db_session):
    site = await _site(db_session, {0: (70, 900, 3.0), 28: (200, 900, 3.0)})
    client = await _client(db_session, gsc_url=site)
    viewer = Viewer(is_admin=True, tasks=False, digests=False, timesheet=False)

    status = (await portfolio(db_session, [client], viewer, today=TODAY))[0]["seo"]
    search = (await search_panel(db_session, [client]))["items"][0]["search"]

    assert (search["clicks"], search["clicks_previous"], search["clicks_change_pct"], search["trend"], search["as_of"]) == (
        status["clicks"], status["clicks_previous"], status["change_pct"], status["trend"], status["as_of"])


async def test_period_changes_the_window(db_session):
    site = await _site(db_session, {0: (5, 10, 1.0), 6: (5, 10, 1.0), 7: (4, 10, 1.0), 89: (1, 10, 1.0), 179: (2, 10, 1.0)})
    client = await _client(db_session, gsc_url=site)

    week = (await search_panel(db_session, [client], days=7))["items"][0]["search"]
    quarter = (await search_panel(db_session, [client], days=90))["items"][0]["search"]

    assert (week["clicks"], week["clicks_previous"], len(week["clicks_series"])) == (10, 4, 7)
    assert (quarter["clicks"], quarter["clicks_previous"], len(quarter["clicks_series"])) == (15, 2, 90)


async def test_total_aligns_dates_counts_shared_sites_once_and_skips_stale_ones(db_session):
    # La primera llega un día más lejos: la suma acaba el día que tienen todas.
    ahead = await _site(db_session, {0: (1000, 1000, 1.0), 1: (10, 100, 1.0), 29: (20, 100, 1.0)})
    behind = await _site(db_session, {0: (5, 100, 3.0), 28: (5, 100, 3.0)}, last=LAST - timedelta(days=1))
    stale = await _site(db_session, {0: (400, 400, 1.0)}, last=LAST - timedelta(days=30))
    clients = [await _client(db_session, name, gsc_url=site)
               for name, site in (("A", ahead), ("A bis", ahead), ("B", behind), ("Parada", stale))]

    panel = await search_panel(db_session, clients)

    assert [i["stale"] for i in panel["items"]] == [False, False, False, True]
    assert panel["items"][3]["search"]["clicks"] == 400
    total = panel["total"]
    assert (total["sites"], total["as_of"]) == (2, "2026-12-20")
    assert (total["clicks"], total["clicks_previous"], total["clicks_series"][-1]) == (15, 25, 15)
    assert total["position"] == 2.0


async def test_overlapping_properties_of_one_site_count_once(db_session):
    host = f"{uuid4().hex[:12]}.es"
    clients = []
    for name, site, clicks in (("Dominio", f"sc-domain:{host}", 100), ("Blog", f"https://blog.{host}/", 30),
                               ("Carpeta", f"https://www.{host}/tienda/", 20)):
        db_session.add(GscSiteSync(site_url=site, backfilled_at=datetime.now(UTC), last_data_date=LAST))
        db_session.add(GscDaily(site_url=site, date=LAST, clicks=clicks, impressions=clicks, position=1.0))
        clients.append(await _client(db_session, name, gsc_url=site))
    await db_session.flush()

    panel = await search_panel(db_session, clients)
    assert (panel["total"]["clicks"], panel["total"]["sites"]) == (100, 1)
    # Cada tarjeta conserva lo suyo; sin la propiedad ancha, las otras dos sí suman.
    assert [i["search"]["clicks"] for i in panel["items"]] == [100, 30, 20]
    assert (await search_panel(db_session, clients[1:]))["total"]["clicks"] == 50


@pytest.mark.parametrize(("wide", "narrow", "expected"), [
    ("sc-domain:acme.es", "https://acme.es/", True),
    ("sc-domain:acme.es", "sc-domain:blog.acme.es", True),
    ("sc-domain:acme.es", "https://noacme.es/", False),
    ("https://acme.es/", "https://acme.es/tienda/", True),
    ("https://acme.es/tienda/", "https://acme.es/", False),
    ("https://acme.es/", "https://acme.es/", False),
])
def test_covers(wide, narrow, expected):
    assert _covers(wide, narrow) is expected


async def test_an_old_drop_never_sets_the_priority(db_session):
    """Importación parada: se avisa de los datos viejos, no de una caída que ya pasó."""
    old = LAST - timedelta(days=30)
    client = await _client(db_session, gsc_url=await _site(db_session, {0: (10, 100, 1.0), 28: (500, 900, 1.0)}, last=old))
    viewer = Viewer(is_admin=True, tasks=False, digests=False, timesheet=False)

    row = (await portfolio(db_session, [client], viewer, today=TODAY))[0]
    assert (row["status"], row["reasons"], row["seo"]["stale"]) == ("watch", ["Sin datos nuevos de Google desde el 21/11/2026"], True)
    # Aunque sea la única web (nada más reciente con que compararla).
    panel = await search_panel(db_session, [client])
    assert panel["items"][0]["stale"] is True and panel["total"]["stale"] is True

    fresh = (await portfolio(db_session, [client], viewer, today=old + timedelta(days=10)))[0]
    assert (fresh["status"], fresh["seo"]["stale"]) == ("act", False)


async def test_without_property_or_not_imported_yet(db_session):
    pending = await _site(db_session, {0: (5, 5, 1.0)}, backfilled=False)
    clients = [await _client(db_session, "Sin web"), await _client(db_session, "Importando", gsc_url=pending)]

    panel = await search_panel(db_session, clients)

    assert panel["total"] is None
    assert [(i["site_url"], i["search"]) for i in panel["items"]] == [(None, None), (pending, None)]


async def test_no_impressions_has_no_ctr_or_position(db_session):
    client = await _client(db_session, gsc_url=await _site(db_session, {}))
    search = (await search_panel(db_session, [client]))["items"][0]["search"]
    assert (search["clicks"], search["ctr"], search["position"], search["trend"], search["clicks_change_pct"]) == (0, None, None, None, None)


async def test_endpoint_scope_period_and_permission(admin_client, make_member_client, db_session):
    shown = await _client(db_session, "Activo")
    await _client(db_session, "Interno", is_internal=True)
    await _client(db_session, "Antiguo", status=ClientStatus.finished)
    await db_session.commit()

    body = (await admin_client.get("/api/clients/search-panel", params={"days": 7})).json()
    assert body["days"] == 7 and [i["client_id"] for i in body["items"]] == [shown.id]
    assert len((await admin_client.get("/api/clients/search-panel", params={"cohort": "all"})).json()["items"]) == 2
    assert (await admin_client.get("/api/clients/search-panel", params={"days": 30})).status_code == 422

    # Con sólo lectura de clientes: el tráfico sí; tareas, resúmenes, horas y web, no.
    reader = await make_member_client([("clients", True, False)])
    assert (await reader.get("/api/clients/search-panel", params={"days": 7})).json() == body
    row = (await reader.get("/api/clients/portfolio")).json()[0]
    assert [row[k] for k in ("tasks", "digest", "month", "uptime", "web_changes")] == [None] * 5 and row["digests"] == []

    outsider = await make_member_client([("tasks", True, False)])
    assert (await outsider.get("/api/clients/search-panel")).status_code == 403


@pytest.mark.parametrize("days", [7, 28, 90])
async def test_empty_portfolio(db_session, days):
    assert await search_panel(db_session, [], days=days) == {"days": days, "total": None, "items": []}
