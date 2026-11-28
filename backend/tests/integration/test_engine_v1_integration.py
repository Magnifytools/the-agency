"""Engine v1 contra Postgres real: enlace, foto atómica, incidencias ``engine_alert`` y resumen.

Engine se simula con `tests/engine_fake.FakeEngine` (formas JSON exactas del contrato).
"""
from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

import httpx
import pytest
from sqlalchemy import select

from backend.db.models import (
    Client, ClientEngineAlert, ClientEngineSnapshot, ClientStatus, Notification, Project, ProjectStatus, User,
    UserPermission, UserRole,
)
from backend.schemas.incident import IncidentDecision
from backend.services import engine_sync
from backend.services.digest_collector import collect_digest_data
from backend.services.engine_integration import AlertBatch, open_api, parse_alert
from backend.services.incident_engine_conditions import ENGINE_ALERT, alert_key, collect_engine_conditions
from backend.services.incidents import decide_incident, reconcile_recipient, visible_incident_clause
from backend.tests.engine_fake import FIT, SAGE, FakeEngine, alert_json, client_json, summary_json

FIT_ID, SAGE_ID = UUID(FIT), UUID(SAGE)
OTHER = "9b2a6c11-0000-4000-8000-000000000004"
NOW = datetime(2026, 11, 28, 12)  # noqa: DTZ001 - el reconciliador trabaja en UTC naive


@pytest.fixture
def fake(monkeypatch):
    return FakeEngine().install(monkeypatch)


def _shared(db):
    """Fábrica de sesiones que devuelve la del test (todo en su transacción)."""
    @asynccontextmanager
    async def factory():
        yield db
    return factory


async def _client(db, **fields) -> Client:
    client = Client(name=fields.pop("name", f"Engine {uuid4().hex[:6]}"), **fields)
    db.add(client)
    await db.flush()
    return client


async def _user(db, role=UserRole.member, modules=("clients",)) -> User:
    user = User(email=f"engine-{uuid4().hex}@test.local", full_name="SEO", hashed_password="x", role=role,
                is_active=True)
    db.add(user)
    await db.flush()
    db.add_all([UserPermission(user_id=user.id, module=m, can_read=True, can_write=False) for m in modules])
    await db.flush()
    return user


async def _own(db, client, user, status=ProjectStatus.active):
    db.add(Project(name="SEO", client_id=client.id, owner_id=user.id, status=status))
    await db.flush()


async def _store(db, client, alerts, *, engine_id=FIT, summary=None, truncated=False, sources=(), now=None):
    batch = AlertBatch(tuple(parse_alert(a) for a in alerts), truncated, tuple(sources))
    return await engine_sync.store_snapshot(db, client.id, UUID(engine_id), summary or {"period": {"days": 30}},
                                            batch, now=now)


async def _snapshot(db, client_id):
    return await db.scalar(select(ClientEngineSnapshot).where(ClientEngineSnapshot.client_id == client_id)
                           .execution_options(populate_existing=True))


async def _incidents(db, user_id):
    return (await db.execute(select(Notification).where(
        Notification.user_id == user_id, Notification.type == ENGINE_ALERT,
    ).order_by(Notification.dedupe_key).execution_options(populate_existing=True))).scalars().all()


# ── Rutas ────────────────────────────────────────────────────────────────────

async def test_sin_configurar_la_vista_lo_dice_y_lo_que_llama_a_engine_da_503(admin_client, db_session):
    client = await _client(db_session)
    view = await admin_client.get(f"/api/clients/{client.id}/engine")
    assert view.status_code == 200
    assert view.json() == {"configured": False, "linked": False, "engine_client_id": None, "engine_url": None,
                           "snapshot": None}
    for method, url, body in (
        ("GET", "/api/engine-v1/clients", None),
        ("PUT", f"/api/clients/{client.id}/engine/link", {"engine_client_id": FIT}),
        ("POST", f"/api/clients/{client.id}/engine", {}),
    ):
        response = await admin_client.request(method, url, json=body)
        assert response.status_code == 503, url
        assert response.json()["detail"]["code"] == "engine_not_configured"


async def test_permisos_como_los_ajustes_del_cliente(fake, db_session, make_member_client):
    client = await _client(db_session)
    reader = await make_member_client([("clients", True, False)])
    assert (await reader.get(f"/api/clients/{client.id}/engine")).status_code == 200
    for method, url, body in (
        ("GET", "/api/engine-v1/clients", None),
        ("PUT", f"/api/clients/{client.id}/engine/link", {"engine_client_id": FIT}),
        ("POST", f"/api/clients/{client.id}/engine", {}),
        ("DELETE", f"/api/clients/{client.id}/engine/link", None),
        ("POST", f"/api/clients/{client.id}/engine/refresh", None),
    ):
        assert (await reader.request(method, url, json=body)).status_code == 403, url
    writer = await make_member_client([("clients", True, True)])
    listed = await writer.get("/api/engine-v1/clients")
    assert listed.status_code == 200
    assert [c["name"] for c in listed.json()["clients"]] == ["Fit Generation", "Sage"]
    assert fake.requests  # sólo los que pueden escribir llegan a Engine


async def test_enlazar_guarda_el_enlace_y_trae_la_primera_foto(admin_client, db_session, fake):
    client = await _client(db_session, gsc_url="sc-domain:fitgeneration.es")
    fake.alerts[FIT] = [alert_json("decay:1"), alert_json("crawl:2", resolved_at="2026-11-28T09:00:00Z")]
    response = await admin_client.put(f"/api/clients/{client.id}/engine/link", json={"engine_client_id": FIT})
    assert response.status_code == 200, response.text
    view = response.json()
    assert view["linked"] and view["engine_client_id"] == FIT
    assert view["engine_url"] == f"https://engine.magnifytools.com/?client={FIT}"
    assert view["snapshot"]["open_alerts"] == 1
    assert view["snapshot"]["alert_sources_unavailable"] == []
    assert view["snapshot"]["summary"]["inventory"]["urls_total"] == 2766
    assert [a["id"] for a in view["snapshot"]["alerts"]] == ["decay:1"]
    assert fake.calls() == [f"PUT /api/integration/v1/clients/{FIT}/link",
                            f"GET /api/integration/v1/clients/{FIT}/summary",
                            f"GET /api/integration/v1/clients/{FIT}/alerts"]
    assert fake.clients[0]["agency_client_id"] == client.id
    detail = (await admin_client.get(f"/api/clients/{client.id}")).json()
    assert detail["engine_client_id"] == FIT and detail["engine_url"] == view["engine_url"]


async def test_si_falla_la_primera_foto_el_enlace_se_guarda_igual(admin_client, db_session, fake):
    client = await _client(db_session)
    fake.summary[FIT] = (500, {"detail": "boom"})
    response = await admin_client.put(f"/api/clients/{client.id}/engine/link", json={"engine_client_id": FIT})
    assert response.status_code == 200
    assert response.json()["linked"] and response.json()["snapshot"] is None


async def test_un_cliente_de_engine_no_se_enlaza_a_dos_clientes(admin_client, db_session, fake):
    linked = await _client(db_session, name="Fit", engine_client_id=FIT_ID)
    other = await _client(db_session)
    response = await admin_client.put(f"/api/clients/{other.id}/engine/link", json={"engine_client_id": FIT})
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "engine_client_linked_elsewhere"
    assert "«Fit»" in response.json()["detail"]["message"] and linked.id
    assert fake.requests == []


async def test_el_409_de_engine_llega_con_su_mensaje(admin_client, db_session, fake):
    client = await _client(db_session)
    fake.clients[1]["agency_client_id"] = client.id  # Engine ya tiene a este cliente enlazado a Sage
    response = await admin_client.put(f"/api/clients/{client.id}/engine/link", json={"engine_client_id": FIT})
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "agency_client_already_linked"
    await db_session.refresh(client)
    assert client.engine_client_id is None


async def test_cambiar_de_cliente_de_engine_suelta_el_anterior_y_su_foto(admin_client, db_session, fake):
    client = await _client(db_session)
    fake.clients.append(client_json(OTHER, name="Fit (nuevo)", slug="fit-nuevo"))
    await admin_client.put(f"/api/clients/{client.id}/engine/link", json={"engine_client_id": FIT})
    fake.requests.clear()
    fake.summary[OTHER] = (500, {"detail": "boom"})  # la foto nueva llegará con el job
    response = await admin_client.put(f"/api/clients/{client.id}/engine/link", json={"engine_client_id": OTHER})
    assert response.status_code == 200
    assert fake.calls()[:2] == [f"DELETE /api/integration/v1/clients/{FIT}/link",
                                f"PUT /api/integration/v1/clients/{OTHER}/link"]
    assert fake.clients[0]["agency_client_id"] is None
    assert response.json()["engine_client_id"] == OTHER
    assert await _snapshot(db_session, client.id) is None  # la foto del cliente anterior ya no vale


async def test_si_engine_rechaza_el_nuevo_enlace_restaura_el_anterior(admin_client, db_session, fake):
    client = await _client(db_session)
    await admin_client.put(f"/api/clients/{client.id}/engine/link", json={"engine_client_id": FIT})
    fake.fail[f"PUT /api/integration/v1/clients/{SAGE}/link"] = httpx.Response(500, json={"detail": "boom"})
    response = await admin_client.put(f"/api/clients/{client.id}/engine/link", json={"engine_client_id": SAGE})
    assert response.status_code == 502
    assert fake.clients[0]["agency_client_id"] == client.id  # vuelve a estar enlazado en Engine
    await db_session.refresh(client)
    assert client.engine_client_id == FIT_ID


async def test_crear_en_engine_con_el_nombre_y_el_dominio(admin_client, db_session, fake):
    client = await _client(db_session, name="Taxfix")
    response = await admin_client.post(f"/api/clients/{client.id}/engine", json={"domain": " Taxfix.com "})
    assert response.status_code == 201, response.text
    assert response.json()["linked"] and response.json()["engine_client_id"].startswith("9e0d7c55")
    assert fake.requests[0].content == f'{{"name":"Taxfix","agency_client_id":{client.id},"domain":"taxfix.com"}}'.encode()
    again = await admin_client.post(f"/api/clients/{client.id}/engine", json={})
    assert again.status_code == 409 and again.json()["detail"]["code"] == "already_linked"


async def test_desenlazar_suelta_en_engine_y_borra_la_foto(admin_client, db_session, fake):
    client = await _client(db_session)
    fake.alerts[FIT] = [alert_json("decay:1")]
    await admin_client.put(f"/api/clients/{client.id}/engine/link", json={"engine_client_id": FIT})
    response = await admin_client.delete(f"/api/clients/{client.id}/engine/link")
    assert response.status_code == 200
    assert response.json()["linked"] is False
    assert fake.calls()[-1] == f"DELETE /api/integration/v1/clients/{FIT}/link"
    assert await _snapshot(db_session, client.id) is None
    assert (await db_session.execute(select(ClientEngineAlert))).scalars().all() == []


async def test_actualizar_trae_la_foto_y_si_engine_falla_conserva_la_anterior(admin_client, db_session, fake):
    client = await _client(db_session)
    assert (await admin_client.post(f"/api/clients/{client.id}/engine/refresh")).status_code == 409
    await admin_client.put(f"/api/clients/{client.id}/engine/link", json={"engine_client_id": FIT})
    fake.summary[FIT] = summary_json(inventory={"urls_total": 3000, "published": None, "new_in_period": None,
                                                "missing_from_sitemap": None})
    fresh = await admin_client.post(f"/api/clients/{client.id}/engine/refresh")
    assert fresh.status_code == 200
    assert fresh.json()["snapshot"]["summary"]["inventory"]["urls_total"] == 3000
    assert fresh.json()["snapshot"]["summary"]["inventory"]["published"] is None  # null, no cero
    fake.summary[FIT] = summary_json()  # resumen bueno…
    fake.fail[f"GET /api/integration/v1/clients/{FIT}/alerts"] = httpx.Response(500, json={"detail": "x"})  # …alertas no
    failed = await admin_client.post(f"/api/clients/{client.id}/engine/refresh")
    assert failed.status_code == 502
    snapshot = await _snapshot(db_session, client.id)
    assert snapshot.summary["inventory"]["urls_total"] == 3000  # o todo o nada


# ── Job ──────────────────────────────────────────────────────────────────────

async def test_el_job_solo_trae_activos_enlazados_y_un_fallo_no_para_al_resto(db_session, fake):
    fit = await _client(db_session, engine_client_id=FIT_ID)
    sage = await _client(db_session, engine_client_id=SAGE_ID)
    await _client(db_session, engine_client_id=UUID(OTHER), status=ClientStatus.paused)
    await _client(db_session)
    fake.summary[SAGE] = summary_json(SAGE, inventory={"urls_total": "muchas"})  # contrato roto
    result = await engine_sync.sync_all(_shared(db_session))
    assert (result.status, result.synced, result.failed) == ("ok", 1, 1)
    assert {r.url.path.split("/")[-2] for r in fake.requests} == {FIT, SAGE}
    assert await _snapshot(db_session, fit.id) is not None
    assert await _snapshot(db_session, sage.id) is None


async def test_un_desenlace_a_mitad_de_la_peticion_gana(db_session):
    client = await _client(db_session, engine_client_id=SAGE_ID)
    assert await _store(db_session, client, [alert_json()], engine_id=FIT) is False
    assert await _snapshot(db_session, client.id) is None


async def test_una_alerta_que_deja_de_venir_no_se_cierra_solo_resolved_at_cierra(db_session):
    """Petición del lado Engine: el listado se corta en 200 y una fuente puede no
    estar disponible, así que la ausencia nunca cierra; sólo ``resolved_at``."""
    client = await _client(db_session, engine_client_id=FIT_ID)
    await _store(db_session, client, [alert_json("decay:1"), alert_json("crawl:2", type="crawl_errors")])
    # Pasada cortada y con la fuente de rastreo caída: no vienen ninguna de las dos.
    await _store(db_session, client, [alert_json(f"decay:n{n}") for n in range(3)], truncated=True,
                 sources=[("crawl_errors", "unavailable"), ("decay_drop", "ok")])
    rows = {r.alert_id: r for r in (await db_session.execute(
        select(ClientEngineAlert).execution_options(populate_existing=True))).scalars()}
    assert {"decay:1", "crawl:2"} <= set(rows) and rows["crawl:2"].resolved_at is None
    snapshot = await _snapshot(db_session, client.id)
    assert snapshot.open_alerts == 5 and snapshot.alert_sources["crawl_errors"] == "unavailable"
    # Engine la manda resuelta: se cierra; vuelve abierta con el mismo id: se reabre.
    await _store(db_session, client, [alert_json("decay:1", resolved_at="2026-11-28T09:00:00Z")])
    assert (await _snapshot(db_session, client.id)).open_alerts == 4
    await _store(db_session, client, [alert_json("decay:1")])
    assert (await _snapshot(db_session, client.id)).open_alerts == 5


async def test_las_resueltas_que_ya_no_vienen_se_borran_a_los_30_dias(db_session):
    client = await _client(db_session, engine_client_id=FIT_ID)
    await _store(db_session, client, [alert_json("decay:vieja", resolved_at="2026-10-01T00:00:00Z"),
                                      alert_json("decay:reciente", resolved_at="2026-11-20T00:00:00Z")],
                 now=datetime(2026, 11, 1, tzinfo=UTC))
    await _store(db_session, client, [], now=datetime(2026, 11, 28, tzinfo=UTC))
    ids = set((await db_session.execute(select(ClientEngineAlert.alert_id))).scalars())
    assert ids == {"decay:reciente"}


async def test_si_la_integracion_de_engine_no_esta_lista_el_job_se_salta_la_pasada(db_session, fake, caplog):
    await _client(db_session, engine_client_id=FIT_ID)
    await _client(db_session, engine_client_id=SAGE_ID)
    fake.summary[FIT] = (503, {"detail": "engine_integration_migration_pending"})
    with caplog.at_level("WARNING"):
        result = await engine_sync.sync_all(_shared(db_session))
    assert (result.status, result.synced, result.failed) == ("unavailable", 0, 0)
    assert len(fake.requests) == 1  # no insiste con el resto
    assert "engine_integration_migration_pending" in caplog.text


# ── Incidencias ──────────────────────────────────────────────────────────────

async def test_las_alertas_abren_incidencias_deduplicadas_y_se_cierran_solas(db_session):
    owner = await _user(db_session)
    client = await _client(db_session, name="Fit", engine_client_id=FIT_ID)
    await _own(db_session, client, owner)
    alerts = [alert_json("decay:1"), alert_json("crawl:2", type="crawl_errors", severity="medium",
                                                title="12 páginas con error", url=None),
              alert_json("sitemap:3", resolved_at="2026-11-28T09:00:00Z")]
    await _store(db_session, client, alerts)
    assert await reconcile_recipient(db_session, owner.id, now=NOW) == {"created": 2, "changed": 2}
    rows = await _incidents(db_session, owner.id)
    assert [r.dedupe_key for r in rows] == [alert_key(client.id, "crawl:2"), alert_key(client.id, "decay:1")]
    crawl, decay = rows
    assert (decay.incident_severity, crawl.incident_severity) == ("critical", "warning")
    assert decay.title == "Engine · Fit: Caída de tráfico: /blog/proteina"
    assert decay.message == ("−42 % clics (14 d vs 14 d) · https://fitgeneration.es/blog/proteina · "
                             "Detectada por Engine el 27/11/2026.")
    assert decay.link_url == f"/clients/{client.id}" and decay.entity_type == "client"

    # El job vuelve a pasar con lo mismo: ni duplica ni cambia nada.
    await _store(db_session, client, alerts)
    assert await reconcile_recipient(db_session, owner.id, now=NOW) == {"created": 0, "changed": 0}
    # Una pasada sin ellas (corte, fuente caída…) tampoco las cierra.
    await _store(db_session, client, [], sources=[("decay_drop", "unavailable")])
    assert await reconcile_recipient(db_session, owner.id, now=NOW) == {"created": 0, "changed": 0}

    # Engine la devuelve resuelta: se cierra; la otra sigue abierta.
    alerts[0]["resolved_at"] = "2026-11-28T11:00:00Z"
    await _store(db_session, client, alerts)
    await reconcile_recipient(db_session, owner.id, now=NOW)
    crawl, decay = await _incidents(db_session, owner.id)
    assert (decay.incident_state, decay.incident_resolution_reason) == ("resolved", "condition_cleared")
    assert crawl.incident_state == "active"

    # Desenlazar cierra todo lo que quedaba.
    await engine_sync.clear_link(db_session, client.id)
    await db_session.flush()
    await reconcile_recipient(db_session, owner.id, now=NOW)
    assert {r.incident_state for r in await _incidents(db_session, owner.id)} == {"resolved"}


async def test_destinatarios_como_la_caida_de_trafico(db_session):
    client = await _client(db_session, engine_client_id=FIT_ID)
    owner = await _user(db_session)
    finished_owner = await _user(db_session)
    no_access_owner = await _user(db_session, modules=("projects",))
    bystander = await _user(db_session)
    admin = await _user(db_session, role=UserRole.admin, modules=())
    await _own(db_session, client, owner, ProjectStatus.planning)
    await _own(db_session, client, finished_owner, ProjectStatus.completed)
    await _own(db_session, client, no_access_owner)
    await _store(db_session, client, [alert_json()])
    received = {u.id: bool(await collect_engine_conditions(db_session, u.id, NOW))
                for u in (owner, finished_owner, no_access_owner, bystander, admin)}
    assert received == {owner.id: True, finished_owner.id: False, no_access_owner.id: False,
                        bystander.id: False, admin.id: True}


@pytest.mark.parametrize("fields", [{"status": ClientStatus.finished}, {"is_internal": True}])
async def test_clientes_antiguos_o_internos_no_avisan(db_session, fields):
    admin = await _user(db_session, role=UserRole.admin, modules=())
    client = await _client(db_session, engine_client_id=FIT_ID, **fields)
    await _store(db_session, client, [alert_json()])
    assert await collect_engine_conditions(db_session, admin.id, NOW) == {}


async def test_un_descarte_vale_mientras_dure_la_alerta_y_una_nueva_deteccion_reavisa(db_session):
    admin = await _user(db_session, role=UserRole.admin, modules=())
    client = await _client(db_session, engine_client_id=FIT_ID)
    await _store(db_session, client, [alert_json("decay:1")])
    await reconcile_recipient(db_session, admin.id, now=NOW)
    (row,) = await _incidents(db_session, admin.id)
    await decide_incident(db_session, admin.id, row.id,
                          IncidentDecision(revision=row.incident_revision, action="dismiss", reason="Ya lo vemos"),
                          now=NOW)
    await reconcile_recipient(db_session, admin.id, now=NOW)
    assert (await _incidents(db_session, admin.id))[0].incident_state == "dismissed"
    await _store(db_session, client, [alert_json("decay:1", detected_at="2026-11-28T10:00:00Z")])
    await reconcile_recipient(db_session, admin.id, now=NOW)
    assert (await _incidents(db_session, admin.id))[0].incident_state == "active"


async def test_la_campana_esconde_al_momento_lo_que_ya_no_esta_abierto(db_session):
    admin = await _user(db_session, role=UserRole.admin, modules=())
    client = await _client(db_session, engine_client_id=FIT_ID)
    await _store(db_session, client, [alert_json("decay:1")])
    await reconcile_recipient(db_session, admin.id, now=NOW)

    async def visible():
        return (await db_session.execute(select(Notification.dedupe_key).where(
            Notification.type == ENGINE_ALERT, visible_incident_clause(admin.id, current_only=True),
        ))).scalars().all()

    assert await visible() == [alert_key(client.id, "decay:1")]
    await _store(db_session, client, [alert_json("decay:1", resolved_at="2026-11-28T11:00:00Z")])
    assert await visible() == []  # antes de la siguiente revisión


# ── Resumen semanal ──────────────────────────────────────────────────────────

async def test_el_resumen_semanal_lleva_el_bloque_y_el_mensual_no(db_session, fake):
    client = await _client(db_session, engine_client_id=FIT_ID)
    async with open_api() as api:
        assert await engine_sync.refresh(db_session, api, client.id, FIT_ID)
    today = datetime.now(UTC).date()
    monday = today - timedelta(days=today.weekday() + 7)
    weekly = await collect_digest_data(db_session, client.id, monday, monday + timedelta(days=6))
    assert weekly["engine"]["new_urls"] == 233 and weekly["engine"]["open_alerts"] == 0
    monthly = await collect_digest_data(db_session, client.id, date(2026, 10, 1), date(2026, 10, 31))
    assert "engine" not in monthly
