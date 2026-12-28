"""Acceso limitado por cliente y por función, contra Postgres real."""
from __future__ import annotations

import re
from datetime import timedelta

import pytest
import pytest_asyncio
from fastapi.routing import APIRoute
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from backend.core.rate_limiter import login_limiter
from backend.db.models import (
    Client, ClientStatus, DigestExternalDeliveryEvent, ExternalDeliveryAction, Notification, PhaseType, Project,
    ProjectPhase, ProjectStatus, Task, TaskStatus, User, UserPermission, UserRole, WeeklyDigest,
)
from backend.services.client_access import LIMITED_MODULES, LIMITED_ROUTES
from backend.services.temporal import business_today, utc_now_naive

pytestmark = pytest.mark.integration

PASSWORD = "una-clave-larga"
ALL = [{"module": m, "can_read": True, "can_write": m == "tasks"} for m in sorted(LIMITED_MODULES)]


@pytest_asyncio.fixture
async def world(db_session):
    fit = Client(name="Fit", status=ClientStatus.active, monthly_budget=1234)
    sage = Client(name="Sage", status=ClientStatus.active)
    db_session.add_all([fit, sage])
    await db_session.flush()
    project = Project(name="SEO Fit", client_id=fit.id, status=ProjectStatus.active, monthly_fee=987, budget_hours=55)
    other = Project(name="SEO Sage", client_id=sage.id, status=ProjectStatus.active)
    db_session.add_all([project, other])
    await db_session.flush()
    db_session.add(ProjectPhase(name="Auditoría", project_id=project.id, phase_type=PhaseType.milestone,
                                description="nota interna"))
    tasks = [
        Task(title="Abierta", client_id=fit.id, project_id=project.id, status=TaskStatus.in_progress),
        Task(title="Sólo por proyecto", project_id=project.id, status=TaskStatus.pending),
        Task(title="Hecha hace poco", client_id=fit.id, status=TaskStatus.completed,
             completed_at=utc_now_naive() - timedelta(days=2)),
        Task(title="Hecha hace mucho", client_id=fit.id, status=TaskStatus.completed,
             completed_at=utc_now_naive() - timedelta(days=90)),
        Task(title="De Sage", client_id=sage.id, status=TaskStatus.pending),
        Task(title="Sin cliente", status=TaskStatus.pending),
    ]
    db_session.add_all(tasks)
    await db_session.commit()
    return {"fit": fit.id, "sage": sage.id, "tasks": {t.title: t.id for t in tasks}, "project": project.id}


@pytest_asyncio.fixture
async def login(app_with_db, monkeypatch):
    opened = []
    # Todos entran desde la misma IP: que el límite de intentos no cruce de una prueba a otra.
    monkeypatch.setattr(login_limiter, "check", lambda *_args, **_kwargs: None)

    async def _login(email):
        client = AsyncClient(transport=ASGITransport(app=app_with_db), base_url="http://test")
        opened.append(client)
        response = await client.post("/api/auth/login", json={"email": email, "password": PASSWORD})
        assert response.status_code == 200, response.text
        client.headers["Authorization"] = f"Bearer {response.json()['access_token']}"
        client.cookies.clear()
        return client

    yield _login
    for client in opened:
        await client.aclose()


async def _invite(admin_client, client_ids, permissions=ALL, email="violeta@fit-example.com"):
    response = await admin_client.post("/api/users", json={
        "email": email, "password": PASSWORD, "full_name": "Violeta Prueba",
        "client_ids": client_ids, "permissions": permissions,
    })
    assert response.status_code == 201, response.text
    return response.json()


async def test_solo_ve_su_cliente(admin_client, login, world):
    created = await _invite(admin_client, [world["fit"]])
    assert created["client_limited"] is True and created["limited_client_ids"] == [world["fit"]]
    violeta = await login("violeta@fit-example.com")
    me = (await violeta.get("/api/auth/me")).json()
    assert me["client_limited"] is True
    assert {p["module"] for p in me["permissions"]} == set(LIMITED_MODULES)
    assert [c["name"] for c in (await violeta.get("/api/portal/clients")).json()] == ["Fit"]

    for method, path in sorted(LIMITED_ROUTES):
        if "{client_id}" not in path:
            continue
        url = path.replace("{client_id}", str(world["sage"])).replace("{task_id}", str(world["tasks"]["De Sage"])).replace("{digest_id}", "1")
        response = await violeta.request(method, url, json={"title": "x", "status": "completed"} if method != "GET" else None)
        assert response.status_code == 404, (method, path, response.status_code)
        for raro in ("abc", "-1", "999999"):
            response = await violeta.request(method, path.replace("{client_id}", raro).replace("{task_id}", "1").replace("{digest_id}", "1"))
            assert response.status_code == 404, (method, path, raro)
    # Ni cambiando el cliente de la ruta ni por el id de una tarea ajena.
    base = f"/api/portal/clients/{world['fit']}/tasks"
    for title in ("De Sage", "Sin cliente"):
        assert (await violeta.patch(f"{base}/{world['tasks'][title]}", json={"status": "completed"})).status_code == 404


async def test_todo_lo_demas_esta_cerrado(admin_client, login, world, app_with_db):
    """Recorre TODAS las rutas: lo que no esté en LIMITED_ROUTES da 403 a quien está limitado."""
    await _invite(admin_client, [world["fit"]])
    violeta = await login("violeta@fit-example.com")
    public = {
        ("POST", "/api/auth/login"), ("GET", "/api/config"), ("GET", "/api/health"), ("GET", "/api/ready"),
        ("GET", "/api/public/clients/{token}"), ("GET", "/api/public/clients/{token}/digests/{digest_id}/pdf"),
        ("GET", "/api/gsc/callback"), ("GET", "/api/calendar/callback"),
        ("POST", "/api/leads/inbound"),
        ("GET", "/extension/update.xml"), ("GET", "/extension/agency-manager.crx"),
        ("GET", "/{full_path:path}"),
    }
    seen, checked = set(), 0
    for route in app_with_db.routes:
        if not isinstance(route, APIRoute):
            continue
        for method in route.methods - {"HEAD"}:
            seen.add((method, route.path))
            if (method, route.path) in LIMITED_ROUTES | public:
                continue
            url = re.sub(r"\{[^}]+\}", str(world["fit"]), route.path)
            response = await violeta.request(method, url)
            assert response.status_code == 403, (method, route.path, response.status_code, response.text[:200])
            checked += 1
    assert checked > 300
    assert LIMITED_ROUTES <= seen, LIMITED_ROUTES - seen
    for _method, path in LIMITED_ROUTES:
        assert "{client_id}" in path or path.startswith("/api/auth/") or path == "/api/portal/clients"


async def test_proyectos_y_tareas_sin_nada_interno(admin_client, login, world):
    await _invite(admin_client, [world["fit"]])
    violeta = await login("violeta@fit-example.com")
    projects = await violeta.get(f"/api/portal/clients/{world['fit']}/projects")
    assert [p["name"] for p in projects.json()] == ["SEO Fit"]
    assert (projects.json()[0]["tasks_total"], projects.json()[0]["phases"][0]["milestone"]) == (2, True)
    tasks = await violeta.get(f"/api/portal/clients/{world['fit']}/tasks")
    assert {t["title"] for t in tasks.json()} == {"Abierta", "Sólo por proyecto", "Hecha hace poco"}
    for text in (projects.text, tasks.text):
        for secret in ("987", "1234", "fee", "budget", "minutes", "hours", "nota interna", "comment"):
            assert secret not in text, secret


async def test_crea_y_mueve_tareas_con_permiso_de_escritura(admin_client, login, world, db_session):
    await _invite(admin_client, [world["fit"]])
    violeta = await login("violeta@fit-example.com")
    base = f"/api/portal/clients/{world['fit']}/tasks"
    created = await violeta.post(base, json={"title": " Cambiar la home ", "due_date": "2027-01-15"})
    assert created.status_code == 201, created.text
    assert (created.json()["title"], created.json()["due_date"], created.json()["assignee"]) == ("Cambiar la home", "2027-01-15", None)
    task = await db_session.get(Task, created.json()["id"])
    assert task.client_id == world["fit"]
    assert await db_session.scalar(select(Notification.title).where(Notification.entity_id == task.id)) == "Fit: «Cambiar la home»"
    # No puede colar otros campos.
    for extra in ({"client_id": world["sage"]}, {"assigned_to": 1}, {"actual_minutes": 5}):
        assert (await violeta.post(base, json={"title": "x", **extra})).status_code == 422
    done = await violeta.patch(f"{base}/{world['tasks']['Abierta']}", json={"status": "completed"})
    assert done.status_code == 200 and done.json()["status"] == "completed"

    read_only = [{**p, "can_write": False} for p in ALL]
    await _invite(admin_client, [world["fit"]], read_only, email="lectora@fit-example.com")
    lectora = await login("lectora@fit-example.com")
    assert (await lectora.get(base)).status_code == 200
    assert (await lectora.post(base, json={"title": "x"})).status_code == 403


async def test_por_funciones(admin_client, login, world):
    await _invite(admin_client, [world["fit"], world["sage"]], [{"module": "digests", "can_read": True, "can_write": False}])
    violeta = await login("violeta@fit-example.com")
    assert len((await violeta.get("/api/portal/clients")).json()) == 2
    assert (await violeta.get(f"/api/portal/clients/{world['fit']}/reports")).status_code == 200
    for path in (f"/api/portal/clients/{world['fit']}/tasks", f"/api/portal/clients/{world['fit']}/projects",
                 f"/api/clients/{world['fit']}/metrics", f"/api/clients/{world['fit']}/web/uptime-targets"):
        assert (await violeta.get(path)).status_code == 403, path


async def test_reportes_solo_los_entregados(admin_client, login, world, db_session):
    today = business_today()
    content = {"greeting": "Hola", "date": "x", "sections": {"done": [], "need": [], "next": []}, "closing": "Adiós"}
    admin_id = await db_session.scalar(select(User.id).where(User.role == UserRole.admin))
    sent, draft = [WeeklyDigest(client_id=world["fit"], period_start=today - timedelta(days=d), content=content,
                                period_end=today - timedelta(days=d - 6), raw_context={}, created_by=admin_id) for d in (14, 7)]
    db_session.add_all([sent, draft])
    await db_session.flush()
    db_session.add(DigestExternalDeliveryEvent(digest_id=sent.id, actor_id=admin_id, action=ExternalDeliveryAction.confirmed,
                                               request_key="a" * 32, request_hash="b" * 64))
    await db_session.commit()
    await _invite(admin_client, [world["fit"]])
    violeta = await login("violeta@fit-example.com")
    base = f"/api/portal/clients/{world['fit']}/reports"
    assert [r["id"] for r in (await violeta.get(base)).json()] == [sent.id]
    assert (await violeta.get(f"{base}/{sent.id}/pdf")).headers["content-type"] == "application/pdf"
    assert (await violeta.get(f"{base}/{draft.id}/pdf")).status_code == 404


async def test_cambiar_el_acceso_vale_al_momento(admin_client, login, world, db_session):
    user = await _invite(admin_client, [world["fit"]])
    violeta = await login("violeta@fit-example.com")
    access = f"/api/users/{user['id']}/access"
    assert (await admin_client.get(access)).json()["client_ids"] == [world["fit"]]
    assert (await admin_client.put(access, json={"client_ids": [world["sage"]], "permissions": ALL})).status_code == 200
    assert [c["name"] for c in (await violeta.get("/api/portal/clients")).json()] == ["Sage"]
    # Un cliente que pasa a Antiguo deja de verse: se queda sin ninguno, no con todos.
    (await db_session.get(Client, world["sage"])).status = ClientStatus.finished
    await db_session.commit()
    assert (await violeta.get("/api/portal/clients")).json() == []
    assert (await violeta.get("/api/clients")).status_code == 403
    # Sin límite pasa a ser del equipo, con los permisos que se le den.
    assert (await admin_client.put(access, json={"client_ids": None, "permissions": ALL})).status_code == 200
    assert (await violeta.get("/api/clients")).status_code == 200


async def test_limites_de_la_configuracion(admin_client, make_member_client, world, db_session):
    user = await _invite(admin_client, [world["fit"]])
    access = f"/api/users/{user['id']}/access"
    write_clients = [{"module": "clients", "can_read": True, "can_write": True}]
    for bad in (
        {"client_ids": [], "permissions": ALL},
        {"client_ids": [999999], "permissions": ALL},
        {"client_ids": [world["fit"]], "permissions": [{"module": "credentials", "can_read": True}]},
        {"client_ids": [world["fit"]], "permissions": write_clients},
    ):
        assert (await admin_client.put(access, json=bad)).status_code == 422, bad
    assert (await admin_client.get(access)).json()["client_ids"] == [world["fit"]]
    assert (await admin_client.put(f"/api/users/{user['id']}/permissions", json={"permissions": write_clients})).status_code == 422
    assert (await admin_client.post(f"/api/users/{user['id']}/permissions", json=["clients"])).status_code == 409
    assert (await admin_client.put(f"/api/users/{user['id']}", json={"role": "admin"})).status_code == 422
    # Rellenar permisos por defecto no toca a quien está limitado.
    await admin_client.post("/api/users/sync-default-permissions")
    modules = set(await db_session.scalars(select(UserPermission.module).where(UserPermission.user_id == user["id"])))
    assert modules == set(LIMITED_MODULES)
    for role, ids in (("admin", [world["fit"]]), ("member", [])):
        response = await admin_client.post("/api/users", json={
            "email": f"x-{role}@fit-example.com", "password": PASSWORD, "full_name": "X", "role": role, "client_ids": ids, "permissions": ALL})
        assert response.status_code == 422
    member = await make_member_client([("clients", True, True)])
    assert (await member.get(access)).status_code == 403
    assert (await member.put(access, json={"client_ids": None, "permissions": []})).status_code == 403
    # El equipo sabe quién está limitado, pero sólo un admin ve a qué clientes.
    row = next(u for u in (await member.get("/api/users")).json()["items"] if u["id"] == user["id"])
    assert row["client_limited"] is True and row["limited_client_ids"] is None


async def test_no_cuenta_como_equipo(admin_client, world):
    await _invite(admin_client, [world["fit"]])
    capacity = await admin_client.get("/api/dashboard/capacity")
    assert capacity.status_code == 200 and "Violeta" not in capacity.text


async def test_un_miembro_normal_sigue_igual(make_member_client, world):
    member = await make_member_client([("clients", True, False), ("tasks", True, False)])
    assert (await member.get("/api/auth/me")).json()["client_limited"] is False
    assert (await member.get("/api/clients")).status_code == 200
    assert len((await member.get("/api/portal/clients")).json()) == 2
