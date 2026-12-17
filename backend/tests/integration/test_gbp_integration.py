"""Google Business contra Postgres real con un Google falso: importación, retención,
fichas del cliente, permisos, pestaña Métricas, OAuth y desconexión."""
from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta

import pytest
import pytest_asyncio
from sqlalchemy import func, select

from backend.api.routes import gbp as gbp_routes
from backend.config import settings
from backend.core.security import encrypt_vault_secret
from backend.db.models import (
    Client, ClientGbpLocation, ClientStatus, GbpConnection, GbpDaily, GbpKeywordMonthly, GbpLocationSync,
    GscConnection,
)
from backend.services import client_metrics, gbp_service
from backend.tests.gbp_fake import FakeGbp

pytestmark = pytest.mark.integration

TODAY = date(2026, 12, 10)
LAST = TODAY - timedelta(days=4)  # Google aún no tiene los 3 últimos días


def _factory(db):
    @asynccontextmanager
    async def factory():
        yield db
    return factory


@pytest.fixture(autouse=True)
def _configured(monkeypatch):
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "cid")
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_SECRET", "secret")
    monkeypatch.setattr(client_metrics, "business_today", lambda: TODAY)


@pytest.fixture
def google(monkeypatch):
    fake = FakeGbp().install(monkeypatch)
    hotel = fake.add_location(111, "Cigarral Hotel", "http://www.cigarral.example/")
    fake.add_location(222, "Otro negocio", "https://otro.example/", account="accounts/2")
    fake.fill_daily(hotel, TODAY - timedelta(days=600), LAST, CALL_CLICKS=1, WEBSITE_CLICKS=2,
                    BUSINESS_DIRECTION_REQUESTS=3, BUSINESS_IMPRESSIONS_MOBILE_MAPS=10,
                    BUSINESS_IMPRESSIONS_DESKTOP_SEARCH=5)
    fake.keywords[(hotel, date(2026, 11, 1))] = [("cigarral toledo", 120, None), ("boda toledo", None, 15)]
    fake.keywords[(hotel, date(2026, 10, 1))] = [("cigarral toledo", 100, None)]
    return fake


@pytest_asyncio.fixture
async def connection(db_session):
    c = GbpConnection(google_email="fichas@example.com", refresh_token=encrypt_vault_secret("rt"),
                      status="connected", connected_at=datetime.now(UTC))
    db_session.add(c)
    await db_session.flush()
    return c


@pytest_asyncio.fixture
async def cigarral(db_session):
    client = Client(name="Cigarral", status=ClientStatus.active, report_profile="local",
                    website="https://www.cigarral.example")
    db_session.add(client)
    await db_session.flush()
    db_session.add(ClientGbpLocation(client_id=client.id, location_name="locations/111", title="Cigarral Hotel"))
    await db_session.flush()
    return client


async def test_importa_16_meses_hasta_el_ultimo_dia_con_datos_y_las_busquedas(db_session, google, connection,
                                                                             cigarral):
    result = await gbp_service.sync_all(_factory(db_session), today=TODAY)
    assert (result["status"], result["synced"], result["failed"]) == ("ok", 1, 0)
    state = await db_session.get(GbpLocationSync, "locations/111")
    assert state.backfilled_at is not None and state.error_code is None
    assert state.last_data_date == LAST and state.connection_id == connection.id
    assert state.keywords_through == date(2026, 11, 1)
    first, last, days = (await db_session.execute(select(
        func.min(GbpDaily.date), func.max(GbpDaily.date), func.count()).where(
        GbpDaily.location_name == "locations/111"))).one()
    # Los días sin dato todavía no se guardan como ceros.
    assert (first, last) == (TODAY - timedelta(days=gbp_service.BACKFILL_DAYS), LAST)
    assert days == (last - first).days + 1
    row = await db_session.get(GbpDaily, ("locations/111", LAST))
    assert (row.call_clicks, row.website_clicks, row.direction_requests, row.impressions_maps_mobile) == (1, 2, 3, 10)
    keywords = (await db_session.execute(select(GbpKeywordMonthly.keyword, GbpKeywordMonthly.impressions,
                                                GbpKeywordMonthly.threshold)
                                         .where(GbpKeywordMonthly.month == date(2026, 11, 1))
                                         .order_by(GbpKeywordMonthly.keyword))).all()
    assert keywords == [("boda toledo", None, 15), ("cigarral toledo", 120, None)]
    # Sólo la ficha enlazada: la otra no se importa.
    assert await db_session.get(GbpLocationSync, "locations/222") is None
    # 486 días en tramos de 180 → 3 peticiones.
    assert len(google.daily_calls()) == 3

    # Segunda pasada: sólo la cola (una petición) y ningún mes de búsquedas nuevo.
    google.requests.clear()
    await gbp_service.sync_all(_factory(db_session), today=TODAY)
    assert len(google.daily_calls()) == 1
    assert not [r for r in google.requests if "searchkeywords" in r.url.path]


async def test_el_ultimo_mes_sin_busquedas_se_reintenta(db_session, google, connection, cigarral):
    google.keywords.pop(("locations/111", date(2026, 11, 1)))
    await gbp_service.sync_all(_factory(db_session), today=TODAY)
    state = await db_session.get(GbpLocationSync, "locations/111")
    assert state.keywords_through == date(2026, 10, 1)
    google.keywords[("locations/111", date(2026, 11, 1))] = [("cigarral", 9, None)]
    await gbp_service.sync_all(_factory(db_session), today=TODAY)
    await db_session.refresh(state)
    assert state.keywords_through == date(2026, 11, 1)


async def test_token_rechazado_marca_la_cuenta_para_reconectar(db_session, google, connection, cigarral):
    google.refresh_status = 400
    result = await gbp_service.sync_all(_factory(db_session), today=TODAY)
    assert result["status"] == "reconnect_required"
    await db_session.refresh(connection)
    assert connection.status == "reconnect_required"
    state = await db_session.get(GbpLocationSync, "locations/111")
    assert state.error_code == "no_access"


async def test_ficha_sin_permiso_apunta_el_error_y_sigue(db_session, google, connection, cigarral):
    google.daily_status = 403
    result = await gbp_service.sync_all(_factory(db_session), today=TODAY)
    assert (result["synced"], result["failed"]) == (0, 1)
    assert (await db_session.get(GbpLocationSync, "locations/111")).error_code == "no_access"


async def test_retencion_borra_fichas_sin_cliente_activo_y_busquedas_viejas(db_session, google, connection,
                                                                           cigarral):
    await gbp_service.sync_all(_factory(db_session), today=TODAY)
    db_session.add(GbpKeywordMonthly(location_name="locations/111", month=date(2025, 1, 1), keyword="vieja",
                                     impressions=3))
    await db_session.flush()
    await gbp_service.prune(db_session, today=TODAY)
    assert await db_session.scalar(select(func.count()).select_from(GbpKeywordMonthly)
                                   .where(GbpKeywordMonthly.keyword == "vieja")) == 0
    assert await db_session.scalar(select(func.count()).select_from(GbpDaily)) > 0
    cigarral.status = ClientStatus.finished
    await db_session.flush()
    await gbp_service.prune(db_session, today=TODAY)
    for model in (GbpDaily, GbpKeywordMonthly, GbpLocationSync):
        assert await db_session.scalar(select(func.count()).select_from(model)) == 0


async def test_elegir_enlazar_y_quitar_fichas(admin_client, db_session, google, connection):
    client = Client(name="Cigarral", status=ClientStatus.active, website="https://www.cigarral.example")
    db_session.add(client)
    await db_session.flush()
    body = (await admin_client.get(f"/api/clients/{client.id}/gbp/candidates")).json()
    assert [loc["location_name"] for loc in body["locations"]] == ["locations/111", "locations/222"]
    assert body["locations"][0]["website"] == "http://www.cigarral.example/"
    assert body["locations"][0]["address"] == "Calle 1, Toledo"
    resp = await admin_client.post(f"/api/clients/{client.id}/gbp/locations",
                                   json={"location_name": "locations/111"})
    assert resp.status_code == 201
    assert [loc["title"] for loc in resp.json()["locations"]] == ["Cigarral Hotel"]
    # Una ficha que ninguna cuenta ve no se enlaza.
    resp = await admin_client.post(f"/api/clients/{client.id}/gbp/locations",
                                   json={"location_name": "locations/999"})
    assert resp.status_code == 409 and resp.json()["detail"]["code"] == "not_visible"
    assert (await admin_client.post(f"/api/clients/{client.id}/gbp/locations",
                                    json={"location_name": "otra/cosa"})).status_code == 422
    view = (await admin_client.get(f"/api/clients/{client.id}/gbp")).json()
    assert view["connected_accounts"] == 1 and len(view["locations"]) == 1
    assert (await admin_client.delete(f"/api/clients/{client.id}/gbp/locations/111")).status_code == 200
    assert (await admin_client.delete(f"/api/clients/{client.id}/gbp/locations/111")).status_code == 404
    assert (await admin_client.get(f"/api/clients/{client.id}/gbp")).json()["locations"] == []


async def test_sin_cuenta_conectada_lo_dice(admin_client, db_session, google):
    client = Client(name="Sin cuenta", status=ClientStatus.active)
    db_session.add(client)
    await db_session.flush()
    resp = await admin_client.get(f"/api/clients/{client.id}/gbp/candidates")
    assert resp.status_code == 409 and resp.json()["detail"]["code"] == "not_connected"


async def test_permisos(make_member_client, db_session, google, connection, cigarral):
    reader = await make_member_client([("clients", True, False)])
    nobody = await make_member_client([])
    assert (await reader.get(f"/api/clients/{cigarral.id}/gbp")).status_code == 200
    assert (await reader.get(f"/api/clients/{cigarral.id}/gbp/candidates")).status_code == 403
    assert (await reader.post(f"/api/clients/{cigarral.id}/gbp/locations",
                              json={"location_name": "locations/111"})).status_code == 403
    assert (await reader.delete(f"/api/clients/{cigarral.id}/gbp/locations/111")).status_code == 403
    assert (await nobody.get(f"/api/clients/{cigarral.id}/gbp")).status_code == 403
    assert (await reader.get("/api/gbp/auth-url")).status_code == 403
    assert (await reader.post(f"/api/gbp/connections/{connection.id}/disconnect")).status_code == 403
    assert (await reader.get("/api/gbp/status")).status_code == 200


async def test_pestana_metricas_y_metricas_clave_del_tipo_local(admin_client, db_session, google, connection,
                                                                cigarral):
    await gbp_service.sync_all(_factory(db_session), today=TODAY)
    body = (await admin_client.get(f"/api/clients/{cigarral.id}/metrics?preset=last_month")).json()
    business = body["business_profile"]
    assert business["status"] == "ok" and business["complete"] is True
    assert business["current"]["calls"] == 30 and business["current"]["website_clicks"] == 60
    assert business["current"]["directions"] == 90 and business["current"]["actions"] == 180
    assert business["current"]["impressions"] == 450
    assert (business["current"]["impressions_maps"], business["current"]["impressions_search"]) == (300, 150)
    assert business["previous"]["calls"] == 31 and business["year_ago"]["calls"] == 30
    assert len(business["series"]) == 30
    keywords = business["keywords"]
    assert keywords["month"] == "2026-11-01" and keywords["total"] == 2
    assert keywords["rows"][0] == {"keyword": "cigarral toledo", "impressions": 120, "threshold": None,
                                   "previous": 100}
    assert keywords["rows"][1]["threshold"] == 15
    metrics = {m["key"]: m for m in body["key_metrics"]}
    assert metrics["gbp_calls"]["value"] == 30 and metrics["gbp_calls"]["change"] == pytest.approx(-3.2)
    # La ficha cuenta para el último día con datos de los periodos móviles.
    rolling = (await admin_client.get(f"/api/clients/{cigarral.id}/metrics")).json()
    assert rolling["period"]["current"]["end"] == LAST.isoformat()


async def test_ficha_enlazada_sin_importar_y_cliente_sin_fichas(admin_client, db_session, cigarral):
    body = (await admin_client.get(f"/api/clients/{cigarral.id}/metrics")).json()
    assert body["business_profile"]["status"] == "not_synced"
    assert {m["key"]: m for m in body["key_metrics"]}["gbp_calls"]["value"] is None
    other = Client(name="Contenidos", status=ClientStatus.active, report_profile="content")
    db_session.add(other)
    await db_session.flush()
    assert (await admin_client.get(f"/api/clients/{other.id}/metrics")).json()["business_profile"] is None


async def test_conectar_por_el_callback_de_search_console(admin_client, db_session, google):
    state = gbp_routes.sign_state(admin_client.test_user.id)
    resp = await admin_client.get("/api/gsc/callback", params={"code": "c", "state": state})
    assert resp.status_code in (302, 307) and resp.headers["location"] == "/settings?gbp=connected"
    connection = await db_session.scalar(select(GbpConnection))
    assert connection.google_email == "fichas@example.com" and connection.refresh_token.startswith("v1:")
    # Sin cuenta de Search Console nueva: es otra conexión.
    assert await db_session.scalar(select(func.count()).select_from(GscConnection)) == 0
    status = (await admin_client.get("/api/gbp/status")).json()
    assert [c["google_email"] for c in status["connections"]] == ["fichas@example.com"]
    assert "refresh_token" not in str(status)


async def test_callback_sin_el_permiso_de_fichas(admin_client, db_session, google):
    google.token_scope = "openid email"
    state = gbp_routes.sign_state(admin_client.test_user.id)
    resp = await admin_client.get("/api/gsc/callback", params={"code": "c", "state": state})
    assert resp.headers["location"] == "/settings?gbp=error&reason=scope_denied"
    assert await db_session.scalar(select(func.count()).select_from(GbpConnection)) == 0


async def test_desconectar_con_purga_y_sin_revocar_si_la_cuenta_sigue_en_search_console(
        admin_client, db_session, google, connection, cigarral, _no_real_google_revoke):
    await gbp_service.sync_all(_factory(db_session), today=TODAY)
    db_session.add(GscConnection(google_email="fichas@example.com", refresh_token="v1:x", status="connected",
                                 connected_at=datetime.now(UTC)))
    await db_session.flush()
    resp = await admin_client.post(f"/api/gbp/connections/{connection.id}/disconnect", json={"purge_data": True})
    body = resp.json()
    assert body["google_revoked"] is False and body["revoke_skipped"] == "shared_with_search_console"
    assert body["purged"]["locations"] == 1
    _no_real_google_revoke.assert_not_awaited()
    assert await db_session.scalar(select(func.count()).select_from(GbpDaily)) == 0
    # El enlace del cliente se queda: con otra cuenta que la vea, se reimporta.
    assert await db_session.scalar(select(func.count()).select_from(ClientGbpLocation)) == 1


async def test_desconectar_sin_purga_revoca(admin_client, db_session, google, connection, cigarral,
                                            _no_real_google_revoke):
    await gbp_service.sync_all(_factory(db_session), today=TODAY)
    body = (await admin_client.post(f"/api/gbp/connections/{connection.id}/disconnect")).json()
    assert body["google_revoked"] is True and body["purged"] is None
    _no_real_google_revoke.assert_awaited_once()
    assert await db_session.scalar(select(func.count()).select_from(GbpDaily)) > 0
