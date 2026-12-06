"""Pestaña Métricas contra Postgres real: sumas del periodo, comparaciones,
detalle de Search Console, GA4 importado y en vivo, tipo de informe y permisos."""
from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import pytest
import pytest_asyncio

from backend.db.models import (
    Client, ClientStatus, Ga4Daily, Ga4LeadDaily, Ga4PropertySync, GscConnection, GscDaily, GscDetailSync,
    GscQueryDaily, GscPageDaily, GscSiteSync,
)
from backend.services import client_metrics, ga4_live

pytestmark = pytest.mark.integration

SITE = "sc-domain:acme.com"
PID = "123456"
TODAY = date(2026, 12, 5)
GSC_LAST = date(2026, 12, 3)
GA4_LAST = date(2026, 12, 2)


@pytest.fixture(autouse=True)
def _fixed_today(monkeypatch):
    monkeypatch.setattr(client_metrics, "business_today", lambda: TODAY)
    client_metrics.clear_live_cache()
    yield
    client_metrics.clear_live_cache()


@pytest_asyncio.fixture
async def acme(db_session):
    now = datetime.now(UTC)
    connection = GscConnection(google_email="seo@magnify.ing", refresh_token="v1:x", status="connected",
                               connected_at=now)
    db_session.add(connection)
    client = Client(name="Acme", status=ClientStatus.active, gsc_url=SITE, ga4_property_id=PID,
                    brand_terms=["acme"], report_profile="local", website="https://acme.com")
    db_session.add(client)
    await db_session.flush()
    db_session.add(GscSiteSync(site_url=SITE, backfilled_at=now, last_synced_at=now, last_data_date=GSC_LAST,
                               connection_id=connection.id))
    db_session.add(GscDetailSync(site_url=SITE, backfilled_at=now, last_synced_at=now, last_data_date=GSC_LAST))
    db_session.add(Ga4PropertySync(property_id=PID, backfilled_at=now, last_synced_at=now,
                                   last_data_date=GA4_LAST, connection_id=connection.id))
    # Totales diarios: 10 clics/100 impresiones cada día desde hace 400 días hasta GSC_LAST.
    day = GSC_LAST - timedelta(days=400)
    while day <= GSC_LAST:
        db_session.add(GscDaily(site_url=SITE, date=day, clicks=10, impressions=100, position=5.0))
        if day <= GA4_LAST:
            db_session.add(Ga4Daily(property_id=PID, date=day, sessions=20, key_events=1.0, ai_sessions=1,
                                    ai_key_events=0.0))
        day += timedelta(days=1)
    # Detalle: 28d acaban en GA4_LAST (la menor de las dos fuentes).
    db_session.add(GscQueryDaily(site_url=SITE, date=GA4_LAST, query="acme tienda", clicks=6, impressions=20,
                                 position=1.0))
    db_session.add(GscQueryDaily(site_url=SITE, date=GA4_LAST, query="zapatos rojos", clicks=3, impressions=60,
                                 position=7.0))
    db_session.add(GscQueryDaily(site_url=SITE, date=GA4_LAST - timedelta(days=30), query="zapatos rojos",
                                 clicks=2, impressions=50, position=9.0))
    db_session.add(GscPageDaily(site_url=SITE, date=GA4_LAST, page="https://acme.com/Zapatos?talla=40",
                                clicks=9, impressions=80, position=4.0))
    db_session.add(Ga4LeadDaily(property_id=PID, date=GA4_LAST, landing_page="acme.com/contacto",
                                channel="Organic Search", leads=3))
    await db_session.flush()
    return client


async def test_resumen_28_dias_acaba_en_la_fuente_mas_atrasada(admin_client, acme):
    body = (await admin_client.get(f"/api/clients/{acme.id}/metrics")).json()
    assert body["profile"] == "local"
    assert body["period"]["current"] == {"start": "2026-11-05", "end": "2026-12-02", "days": 28}
    search = body["search"]
    assert search["status"] == "ok" and search["complete"] is True
    assert search["current"] == {"clicks": 280, "impressions": 2800, "ctr": 10.0, "position": 5.0}
    assert search["previous"]["clicks"] == 280
    assert search["year_ago"]["clicks"] == 280
    assert len(search["series"]) == 28
    detail = search["detail"]
    assert detail["available"] and detail["previous_available"]
    assert [q["key"] for q in detail["queries"]] == ["acme tienda", "zapatos rojos"]
    zapatos = detail["queries"][1]
    assert zapatos["previous_clicks"] == 2 and zapatos["clicks_change_pct"] == 50.0
    # La ruta conserva mayúsculas y parámetros.
    assert detail["pages"][0]["label"] == "/Zapatos?talla=40"
    # Marca sólo sobre lo identificado; lo oculto aparte.
    assert detail["brand"] == {"brand_clicks": 6, "generic_clicks": 3, "identified_clicks": 9,
                               "hidden_clicks": 271}
    analytics = body["analytics"]
    assert analytics["current"] == {"sessions": 560, "key_events": 28.0, "ai_sessions": 28, "conversion_rate": 5.0}
    assert analytics["leads"]["current"] == 3 and analytics["leads"]["previous"] is None
    assert analytics["leads"]["landings"] == [{"landing_page": "acme.com/contacto", "leads": 3}]
    keys = {m["key"]: m for m in body["key_metrics"]}
    assert list(keys) == client_metrics.KEY_METRICS["local"]
    assert keys["generic_clicks"]["value"] == 3 and keys["clicks"]["change"] == 0.0
    assert body["business_profile"] == {"status": "not_available"}


async def test_mes_pasado_y_falta_de_datos_del_ano_anterior(admin_client, acme):
    body = (await admin_client.get(f"/api/clients/{acme.id}/metrics", params={"preset": "last_month"})).json()
    assert body["period"]["current"]["start"] == "2026-11-01" and body["period"]["natural_month"] is True
    assert body["search"]["current"]["clicks"] == 300
    assert body["search"]["previous"]["clicks"] == 310
    # Los datos empiezan el 29 oct 2025: noviembre de 2025 está entero.
    assert body["search"]["year_ago"]["clicks"] == 300
    # Un año más atrás ya no hay datos: null, no cero.
    old = (await admin_client.get(f"/api/clients/{acme.id}/metrics",
                                  params={"preset": "custom", "start": "2025-11-01", "end": "2025-11-30"})).json()
    assert old["search"]["year_ago"] is None and old["analytics"]["year_ago"] is None
    # Fuera de los 120 días del detalle: sin búsquedas ni páginas.
    assert old["search"]["detail"]["available"] is False


async def test_rango_propio_invalido_es_422(admin_client, acme):
    resp = await admin_client.get(f"/api/clients/{acme.id}/metrics",
                                  params={"preset": "custom", "start": "2026-11-01", "end": "2026-12-05"})
    assert resp.status_code == 422 and resp.json()["detail"]["code"] == "invalid_dates"
    assert (await admin_client.get(f"/api/clients/{acme.id}/metrics", params={"preset": "1y"})).status_code == 422


async def test_sin_propiedades(admin_client, db_session):
    client = Client(name="Nada", status=ClientStatus.active)
    db_session.add(client)
    await db_session.flush()
    body = (await admin_client.get(f"/api/clients/{client.id}/metrics")).json()
    assert body["search"] == {"status": "no_property"} and body["analytics"] == {"status": "no_property"}
    assert body["profile"] is None and body["business_profile"] is None
    assert [m["key"] for m in body["key_metrics"]] == client_metrics.KEY_METRICS[None]
    assert all(m["value"] is None for m in body["key_metrics"])
    assert (await admin_client.get("/api/clients/999999/metrics")).status_code == 404


async def test_tipo_de_informe_se_guarda_valida_y_se_borra(admin_client, acme):
    url = f"/api/clients/{acme.id}"
    resp = await admin_client.put(url, json={"report_profile": "ecommerce"})
    assert resp.status_code == 200 and resp.json()["report_profile"] == "ecommerce"
    assert (await admin_client.put(url, json={"report_profile": "tienda"})).status_code == 422
    resp = await admin_client.put(url, json={"report_profile": None})
    assert resp.status_code == 200 and resp.json()["report_profile"] is None
    # Guardar otro campo no lo toca.
    await admin_client.put(url, json={"report_profile": "leads"})
    resp = await admin_client.put(url, json={"notes": "x"})
    assert resp.json()["report_profile"] == "leads"


async def test_permisos(make_member_client, member_client, acme):
    for method, path in (("get", "metrics"), ("get", "metrics/analytics"), ("post", "metrics/pagespeed")):
        kwargs = {"json": {}} if method == "post" else {}
        resp = await getattr(member_client, method)(f"/api/clients/{acme.id}/{path}", **kwargs)
        assert resp.status_code == 403
    reader = await make_member_client([("clients", True, False)])
    assert (await reader.get(f"/api/clients/{acme.id}/metrics")).status_code == 200
    assert (await reader.put(f"/api/clients/{acme.id}", json={"report_profile": "local"})).status_code == 403


async def test_ga4_en_vivo_canales_landings_y_ecommerce(admin_client, db_session, acme, monkeypatch):
    acme.report_profile = "ecommerce"
    await db_session.flush()
    prop = ga4_live.ClientProperty(PID, 1, "v1:x", "seo@magnify.ing", [], [])
    bodies = []

    async def fake_property(db, client, **kwargs):
        return prop

    async def fake_report(p, body):
        bodies.append(body)
        dims = [d["name"] for d in body.get("dimensions", [])]
        if dims == ["sessionDefaultChannelGroup"]:
            return {"rows": [
                {"dimensionValues": [{"value": "Organic Search"}, {"value": "current"}],
                 "metricValues": [{"value": "300"}, {"value": "12"}, {"value": "0.61"}]},
                {"dimensionValues": [{"value": "Direct"}, {"value": "current"}],
                 "metricValues": [{"value": "100"}, {"value": "2"}, {"value": "0.5"}]},
                {"dimensionValues": [{"value": "Organic Search"}, {"value": "previous"}],
                 "metricValues": [{"value": "200"}, {"value": "8"}, {"value": "0.6"}]},
                {"dimensionValues": [{"value": "Referral"}, {"value": "previous"}],
                 "metricValues": [{"value": "50"}, {"value": "0"}, {"value": "0.4"}]},
            ]}
        if dims == ["landingPage"]:
            return {"rows": [{"dimensionValues": [{"value": "/"}], "metricValues": [{"value": "250"}, {"value": "5"}]}]}
        return {"rows": [
            {"dimensionValues": [{"value": "current"}], "metricValues": [{"value": "10"}, {"value": "1234.5"}]},
            {"dimensionValues": [{"value": "previous"}], "metricValues": [{"value": "8"}, {"value": "1000"}]},
        ]}

    monkeypatch.setattr(ga4_live, "client_property", fake_property)
    monkeypatch.setattr(ga4_live, "run_report", fake_report)
    body = (await admin_client.get(f"/api/clients/{acme.id}/metrics/analytics")).json()
    assert [c["channel"] for c in body["channels"]] == ["Organic Search", "Direct", "Referral"]
    organic = body["channels"][0]
    assert organic["sessions_change_pct"] == 50.0 and organic["engagement_rate"] == 61.0
    assert body["channels"][2]["sessions"] == 0 and body["channels"][2]["previous_sessions"] == 50
    assert body["organic"] == {"sessions": 300, "key_events": 12}
    assert body["landings"] == [{"landing_page": "/", "sessions": 250, "key_events": 5}]
    assert body["ecommerce"]["revenue"] == 1234.5 and body["ecommerce"]["purchases_change_pct"] == 25.0
    assert bodies[0]["dateRanges"][0] == {"startDate": "2026-11-05", "endDate": "2026-12-02", "name": "current"}
    # Segunda vez, de la caché: no vuelve a preguntar a Google.
    await admin_client.get(f"/api/clients/{acme.id}/metrics/analytics")
    assert len(bodies) == 3


async def test_ga4_en_vivo_sin_propiedad_devuelve_el_codigo(admin_client, db_session):
    client = Client(name="Sin GA4", status=ClientStatus.active)
    db_session.add(client)
    await db_session.flush()
    resp = await admin_client.get(f"/api/clients/{client.id}/metrics/analytics")
    assert resp.status_code == 409 and resp.json()["detail"]["code"] == "no_property"


async def test_pagespeed_sin_web(admin_client, db_session):
    client = Client(name="Sin web", status=ClientStatus.active)
    db_session.add(client)
    await db_session.flush()
    resp = await admin_client.post(f"/api/clients/{client.id}/metrics/pagespeed", json={})
    assert resp.status_code == 409 and resp.json()["detail"]["code"] == "no_website"
