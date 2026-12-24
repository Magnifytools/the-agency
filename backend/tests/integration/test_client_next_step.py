"""Siguiente paso de cada cliente (qué, quién, para cuándo) contra Postgres real."""
from datetime import UTC, date, datetime, timedelta

import pytest

from backend.db.models import (
    Client, ClientReportPolicy, ClientStatus, GscDaily, GscSiteSync, Project, ProjectStatus, Task, TaskStatus,
    WebOutage, WebUptimeState, WebUptimeTarget,
)
from backend.services.client_status import Viewer, portfolio

pytestmark = pytest.mark.integration

TODAY = date(2026, 12, 24)
ALL = Viewer(is_admin=True, tasks=True, digests=True, timesheet=True, web=True, projects=True)


async def _client(db, name="Cliente", **fields):
    client = Client(name=name, status=ClientStatus.active, **fields)
    db.add(client)
    await db.flush()
    return client


async def _task(db, client, title, *, due=None, status=TaskStatus.in_progress, **fields):
    task = Task(client_id=client.id, title=title, status=status,
                due_date=datetime.combine(due, datetime.min.time()) if due else None, **fields)
    db.add(task)
    await db.flush()
    return task


async def _drop(db, client, site):
    client.gsc_url = site
    last = TODAY - timedelta(days=3)
    db.add_all([
        GscSiteSync(site_url=site, backfilled_at=datetime.now(UTC), last_data_date=last),
        GscDaily(site_url=site, date=last, clicks=100, impressions=1000, position=5.0),
        GscDaily(site_url=site, date=last - timedelta(days=28), clicks=1000, impressions=9000, position=5.0),
    ])
    await db.flush()


async def _rows(db, *clients, viewer=ALL):
    return await portfolio(db, list(clients), viewer, today=TODAY)


async def test_the_longest_overdue_task_with_its_owner_date_and_blocker(db_session, member_user):
    client = await _client(db_session)
    blocker = await _task(db_session, client, "Aprobar catálogo")
    oldest = await _task(db_session, client, "Publicar catálogo", due=date(2026, 12, 20), assigned_to=member_user.id, depends_on=blocker.id)
    await _task(db_session, client, "Más reciente", due=date(2026, 12, 22))
    await _task(db_session, client, "Retirada", due=date(2026, 12, 1), retired_at=datetime(2026, 12, 2), retired_reason="Ya no se hace")
    await _task(db_session, client, "Hecha", due=date(2026, 12, 1), status=TaskStatus.completed)

    [row] = await _rows(db_session, client)
    assert (row["reasons"][0], row["main_reason"]) == ("2 tareas vencidas", "overdue")
    assert row["next_step"] == {
        "kind": "overdue", "title": "Publicar catálogo", "task_id": oldest.id, "date": "2026-12-20",
        "owner": member_user.short_name or member_user.full_name, "owner_visible": True,
        "waiting_for": None, "blocked_by": {"id": blocker.id, "title": "Aprobar catálogo"},
    }

    # Con el bloqueo resuelto, la tarea sigue vencida pero ya no está bloqueada.
    blocker.status = TaskStatus.completed
    await db_session.flush()
    assert (await _rows(db_session, client))[0]["next_step"]["blocked_by"] is None


async def test_late_followup_says_what_it_waits_for_and_nobody_owns_it(db_session):
    client = await _client(db_session)
    await _task(db_session, client, "Catálogo", status=TaskStatus.waiting, waiting_for="Aprobación del cliente", follow_up_date=date(2026, 12, 22))
    step = (await _rows(db_session, client))[0]["next_step"]
    assert (step["kind"], step["waiting_for"], step["date"]) == ("followup", "Aprobación del cliente", "2026-12-22")
    assert (step["owner"], step["owner_visible"]) == (None, True)


async def test_without_reasons_the_next_dated_task(db_session):
    client = await _client(db_session)
    empty = await _client(db_session, "Vacío")
    await _task(db_session, client, "Más tarde", due=date(2026, 12, 30))
    await _task(db_session, client, "Planificada", scheduled_date=date(2026, 12, 28))
    await _task(db_session, client, "En espera", due=date(2026, 12, 24), status=TaskStatus.waiting)
    rows = {r["client_name"]: r for r in await _rows(db_session, client, empty)}
    assert rows["Cliente"]["status"] == "ok"
    assert [rows["Cliente"]["next_step"][k] for k in ("kind", "title", "date")] == ["next", "Planificada", "2026-12-28"]
    assert rows["Vacío"]["next_step"] is None


async def test_late_report_uses_its_responsible_and_deadline(db_session, member_user):
    client = await _client(db_session)
    db_session.add(ClientReportPolicy(client_id=client.id, monthly_enabled=True, responsible_user_id=member_user.id))
    await db_session.flush()
    step = (await _rows(db_session, client))[0]["next_step"]
    assert (step["kind"], step["date"], step["owner"]) == ("digest_monthly", "2026-12-05", member_user.short_name or member_user.full_name)


async def test_operational_reasons_lead_over_traffic_and_owners_need_projects(db_session, admin_user):
    traffic = await _client(db_session, "A tráfico")
    await _drop(db_session, traffic, "sc-domain:trafico.es")
    db_session.add_all([Project(name=f"P{i}", client_id=traffic.id, status=ProjectStatus.active, owner_id=admin_user.id) for i in range(2)])
    both = await _client(db_session, "B las dos cosas")
    await _drop(db_session, both, "sc-domain:ambas.es")
    for i in range(3):
        await _task(db_session, both, f"Vencida {i}", due=date(2026, 12, 20 + i))
    down = await _client(db_session, "C caída")
    target = WebUptimeTarget(client_id=down.id, url="https://caida.es/", label="Home", is_active=True)
    db_session.add(target)
    await db_session.flush()
    since = datetime(2026, 12, 23, 23, 30, tzinfo=UTC)  # ya es día 24 en Madrid
    db_session.add_all([
        WebUptimeState(target_id=target.id, status="down", status_since=since, last_checked_at=since),
        WebOutage(target_id=target.id, kind="down", started_at=since, confirmed_at=since, cause="timeout"),
    ])
    await db_session.flush()

    rows = await _rows(db_session, traffic, both, down)
    assert [r["client_name"] for r in rows] == ["C caída", "B las dos cosas", "A tráfico"]
    assert [r["status"] for r in rows] == ["act"] * 3
    assert rows[0]["next_step"]["date"] == "2026-12-24"
    assert rows[1]["reasons"] == ["3 tareas vencidas", "El tráfico de Google cae un 90 % en 28 días"]
    owner = admin_user.short_name or admin_user.full_name
    assert (rows[2]["next_step"]["owner"], rows[2]["next_step"]["date"]) == (owner, "2026-12-21")

    # Sin leer proyectos ni tareas: sigue el motivo que puede ver, sin nombre ni título de nadie.
    blind = Viewer(is_admin=False, tasks=False, digests=False, timesheet=False)
    for row in await _rows(db_session, traffic, both, down, viewer=blind):
        step = row["next_step"]
        assert row["client_name"] != "C caída" or (row["status"], step) == ("no_data", None)
        assert step is None or (step["kind"], step["title"], step["owner"], step["owner_visible"]) == ("seo", None, None, False)
