"""Cronograma de causas (Control SEO → Cronograma) contra Postgres: clics
diarios, secciones y grupos por día dentro del detalle, sucesos por fila según
los permisos y notas con tramo, fila y certeza."""
from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
import pytest_asyncio

from backend.db.models import (
    Client, ClientStatus, GscDaily, GscDetailSync, GscPageDaily, GscSiteSync, SeoAnnotation, Task, TaskStatus,
    WebChange, WebChangeItem, WebOutage, WebUptimeTarget, WebWatch,
)
from backend.services import google_search_status, seo_control

pytestmark = pytest.mark.integration

SITE = "sc-domain:crono.com"
END = date(2026, 12, 14)


@pytest_asyncio.fixture(autouse=True)
async def _fresh_cache():
    seo_control.clear_cache()
    yield
    seo_control.clear_cache()


def _day(offset: int) -> date:
    return END - timedelta(days=offset)


async def _client(db, *, groups=None, detail=True):
    client = Client(name="Crono", status=ClientStatus.active, gsc_url=SITE, brand_terms=[],
                    seo_page_groups=groups or [])
    db.add(client)
    now = datetime.now(UTC)
    db.add(GscSiteSync(site_url=SITE, backfilled_at=now, last_synced_at=now, last_data_date=END))
    if detail:
        db.add(GscDetailSync(site_url=SITE, backfilled_at=now, last_synced_at=now, last_data_date=END))
    for offset in range(0, 400):
        db.add(GscDaily(site_url=SITE, date=_day(offset), clicks=100 + offset % 7, impressions=1000, position=5.0))
    for offset in range(0, 60):
        db.add(GscPageDaily(site_url=SITE, date=_day(offset), page="https://crono.com/zapatillas/rojas",
                            clicks=10 if offset < 20 else 40, impressions=100, position=4.0))
        db.add(GscPageDaily(site_url=SITE, date=_day(offset), page="https://crono.com/blog/guia",
                            clicks=5, impressions=50, position=8.0))
        db.add(GscPageDaily(site_url=SITE, date=_day(offset), page="https://crono.com/sin-clics",
                            clicks=0, impressions=30, position=20.0))
    await db.flush()
    return client


async def test_cronograma_trae_clics_secciones_y_grupos(admin_client, db_session):
    groups = [{"name": "Categorías", "rules": [{"type": "prefix", "value": "/zapatillas/"}]}]
    client = await _client(db_session, groups=groups)

    res = await admin_client.get(f"/api/clients/{client.id}/seo/timeline", params={"months": 3})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["status"] == "ok"
    assert body["range"]["end"] == END.isoformat()
    assert body["range"]["start"] == (END - timedelta(days=90)).isoformat()
    assert len(body["daily"]) == 91
    assert body["daily"][-1] == {"date": END.isoformat(), "clicks": 100, "impressions": 1000}

    # El detalle empieza donde hay páginas (60 días), no al principio del periodo.
    assert body["detail"] == {"start": _day(59).isoformat(), "end": END.isoformat()}
    sections = {s["key"]: s for s in body["sections"]}
    assert list(sections) == ["/zapatillas", "/blog"]  # por clics; la que no tiene clics no sale
    zapatillas = sections["/zapatillas"]["clicks"]
    assert len(zapatillas) == 60 and zapatillas[0] == 40 and zapatillas[-1] == 10
    assert [g["key"] for g in body["groups"]] == ["Categorías"]
    assert body["groups"][0]["total_clicks"] == sections["/zapatillas"]["total_clicks"]
    assert body["has_groups"] is True and body["groups_error"] is None


async def test_rango_propio_y_validaciones(admin_client, db_session):
    client = await _client(db_session, detail=False)
    url = f"/api/clients/{client.id}/seo/timeline"
    body = (await admin_client.get(url, params={"from": _day(10).isoformat(), "to": "2027-01-31"})).json()
    # El final no pasa del último día con datos y sin detalle no hay secciones.
    assert body["range"] == {"start": _day(10).isoformat(), "end": END.isoformat()}
    assert body["detail"] is None and body["sections"] == []

    assert (await admin_client.get(url, params={"months": 5})).status_code == 422
    assert (await admin_client.get(url, params={"from": "2026-01-01"})).status_code == 422
    assert (await admin_client.get(url, params={"from": "2024-01-01", "to": "2026-01-01"})).status_code == 422
    assert (await admin_client.get("/api/clients/999999/seo/timeline")).status_code == 404


async def test_sin_search_console_importado(admin_client, db_session):
    client = Client(name="Sin datos", status=ClientStatus.active, gsc_url="sc-domain:nada.com")
    db_session.add(client)
    await db_session.flush()
    body = (await admin_client.get(f"/api/clients/{client.id}/seo/timeline")).json()
    assert body["status"] != "ok" and "daily" not in body


async def _web_rows(db, client, admin_user):
    target = WebUptimeTarget(client_id=client.id, url="https://crono.com/", label="Portada")
    watch = WebWatch(client_id=client.id, url="https://crono.com/zapatillas/", label="Zapatillas")
    db.add_all([target, watch])
    await db.flush()
    db.add(WebOutage(target_id=target.id, kind="down", started_at=datetime(2026, 12, 1, 23, 30, tzinfo=UTC),
                     confirmed_at=datetime(2026, 12, 1, 23, 35, tzinfo=UTC),
                     ended_at=datetime(2026, 12, 2, 9, 0, tzinfo=UTC)))
    change = WebChange(id=uuid.uuid4(), client_id=client.id, watch_id=watch.id, max_severity="critical",
                       detected_at=datetime(2026, 12, 3, 7, 0, tzinfo=UTC))
    db.add(change)
    await db.flush()
    db.add_all([
        WebChangeItem(change_id=change.id, client_id=client.id, kind="seo", field="canonical",
                      severity="critical", rule_code="CANONICAL_CHANGED"),
        WebChangeItem(change_id=change.id, client_id=client.id, kind="seo", field="h2",
                      severity="info", rule_code="H2_CHANGED"),
    ])
    db.add(Task(title="Arreglar canonical", client_id=client.id, status=TaskStatus.completed,
                completed_at=datetime(2026, 12, 4, 23, 30), link_url="https://crono.com/zapatillas/",
                created_by=admin_user.id))
    await db.flush()
    return change


async def test_sucesos_por_fila_y_hora_de_la_agencia(admin_client, db_session, admin_user, _no_real_google_status):
    client = await _client(db_session)
    change = await _web_rows(db_session, client, admin_user)
    _no_real_google_status.return_value = google_search_status.parse_incidents([
        {"begin": "2026-11-10T16:00:00+00:00", "end": "2026-11-28T08:00:00+00:00",
         "external_desc": "November 2026 core update", "service_name": "Ranking", "uri": "incidents/core"},
        {"begin": "2026-12-05T10:00:00+00:00", "external_desc": "Crawling issue", "service_name": "Crawling"},
    ])
    db_session.add(SeoAnnotation(client_id=client.id, date=date(2026, 11, 20), end_date=date(2026, 11, 25),
                                 text="Plantilla nueva de categorías", lane="web", certainty="suspected",
                                 created_by=admin_user.id))
    await db_session.flush()

    body = (await admin_client.get(f"/api/clients/{client.id}/seo/timeline", params={"months": 3})).json()
    events = {(e["lane"], e["kind"]): e for e in body["events"]}
    assert body["sources"] == {"web": True, "tasks": True}

    google = next(e for e in body["events"] if e["kind"] == "google" and e["row"] == "Updates")
    assert google["title"] == "November 2026 core update" and google["end_date"] == "2026-11-28" and google["severity"] == "update"
    assert any(e["row"] == "Incidencias" for e in body["events"] if e["kind"] == "google")

    # La caída empieza a las 23:30 UTC del 1: en Madrid ya es día 2.
    outage = events[("servidor", "outage")]
    assert outage["date"] == "2026-12-02" and outage["end_date"] is None
    assert outage["title"].startswith("La web no respondía: Portada")

    web = events[("tecnico", "web_change")]
    assert web["row"] == "Canonical" and web["count"] == 1 and web["severity"] == "critical"
    assert web["href"] == f"/web/cambios/{change.id}"
    assert not any(e["kind"] == "web_change" and e["row"] == "h2" for e in body["events"])  # info no sale

    task = events[("tareas", "task")]
    assert task["date"] == "2026-12-05" and task["href"].startswith("/tasks?task=")

    note = events[("web", "manual")]
    assert note["date"] == "2026-11-20" and note["end_date"] == "2026-11-25"
    assert note["certainty"] == "suspected" and note["author"] == admin_user.full_name


async def test_sin_permiso_de_web_ni_tareas_no_salen_sus_filas(make_member_client, db_session, admin_user):
    member = await make_member_client([("clients", True, False)])
    client = await _client(db_session)
    await _web_rows(db_session, client, admin_user)
    body = (await member.get(f"/api/clients/{client.id}/seo/timeline", params={"months": 3})).json()
    assert body["sources"] == {"web": False, "tasks": False}
    assert {e["kind"] for e in body["events"]} <= {"manual", "google"}


async def test_notas_con_tramo_fila_y_certeza(admin_client, db_session):
    client = await _client(db_session, detail=False)
    url = f"/api/clients/{client.id}/seo/annotations"
    created = await admin_client.post(url, json={"date": "2026-12-01", "end_date": "2026-12-03",
                                                 "text": "Canonical a la portada", "lane": "tecnico",
                                                 "certainty": "since_unknown"})
    assert created.status_code == 201, created.text
    note = created.json()
    assert note["lane"] == "tecnico" and note["certainty"] == "since_unknown" and note["end_date"] == "2026-12-03"

    # Sin fila ni certeza, como antes: web y comprobado.
    plain = (await admin_client.post(url, json={"date": "2026-12-02", "text": "Otra"})).json()
    assert plain["lane"] == "web" and plain["certainty"] == "confirmed" and plain["end_date"] is None

    patched = await admin_client.patch(f"{url}/{note['id']}", json={"certainty": "confirmed", "end_date": None})
    assert patched.status_code == 200, patched.text
    assert patched.json()["certainty"] == "confirmed" and patched.json()["end_date"] is None
    assert patched.json()["text"] == "Canonical a la portada"

    bad = await admin_client.patch(f"{url}/{note['id']}", json={"end_date": "2026-11-01"})
    assert bad.status_code == 422
    assert (await admin_client.patch(f"{url}/{note['id']}", json={"lane": "inventada"})).status_code == 422
    assert (await admin_client.patch(f"{url}/{note['id']}", json={"text": "   "})).status_code == 422
    assert (await admin_client.patch(f"{url}/{note['id']}", json={"color": "red"})).status_code == 422
    assert (await admin_client.post(url, json={"date": "2026-12-02", "end_date": "2026-12-01", "text": "x"})).status_code == 422
    assert (await admin_client.patch(f"/api/clients/999999/seo/annotations/{note['id']}", json={"text": "x"})).status_code == 404

    # «Qué ha pasado» también devuelve el tramo, la fila y la certeza.
    listed = (await admin_client.get(url, params={"from": "2026-11-25", "to": "2026-12-14"})).json()["items"]
    manual = {item["title"]: item for item in listed if item["kind"] == "manual"}
    assert manual["Canonical a la portada"]["lane"] == "tecnico"


async def test_editar_notas_pide_escritura_de_clientes(make_member_client, db_session, admin_user):
    member = await make_member_client([("clients", True, False)])
    client = await _client(db_session, detail=False)
    note = SeoAnnotation(client_id=client.id, date=date(2026, 12, 1), text="Nota", created_by=admin_user.id)
    db_session.add(note)
    await db_session.flush()
    res = await member.patch(f"/api/clients/{client.id}/seo/annotations/{note.id}", json={"text": "Otra"})
    assert res.status_code == 403
