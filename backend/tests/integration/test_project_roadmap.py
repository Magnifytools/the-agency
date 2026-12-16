"""Hoja de ruta del proyecto: iniciativas e hitos, reparto de tareas y Semana."""
from datetime import date
from uuid import uuid4

import pytest
from sqlalchemy import select

from backend.db.models import (
    Client, PhaseType, Project, ProjectPhase, ProjectStatus, Task, TaskStatus, User, UserRole,
)
from backend.services import project_roadmap
from backend.services.project_roadmap import spread_days, working_days

pytestmark = pytest.mark.integration

# Lunes. Lejos de hoy para que las tareas planificadas sigan Pendientes.
TODAY = date(2030, 3, 4)


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(project_roadmap, "business_today", lambda: TODAY)


async def _project(db_session, *, status=ProjectStatus.active) -> Project:
    client = Client(name=f"Cliente {uuid4().hex[:6]}")
    db_session.add(client)
    await db_session.flush()
    project = Project(name="Web nueva", client_id=client.id, status=status)
    db_session.add(project)
    await db_session.flush()
    return project


async def _user(db_session) -> User:
    user = User(email=f"r-{uuid4().hex}@example.test", full_name="Ana Ruiz", hashed_password="x",
                role=UserRole.member, cost_per_hour=0, is_active=True)
    db_session.add(user)
    await db_session.flush()
    return user


def test_spread_days_reparte_uniforme_y_empieza_el_primer_dia():
    days = working_days(date(2030, 3, 4), date(2030, 3, 15))
    assert len(days) == 10
    assert spread_days(days, 2) == [date(2030, 3, 4), date(2030, 3, 11)]
    assert spread_days(days, 10) == days
    # Más tareas que días: varias el mismo día, nunca fuera del tramo.
    many = spread_days(days[:2], 5)
    assert many == [days[0], days[0], days[0], days[1], days[1]]
    assert spread_days(days, 0) == []


def test_working_days_salta_fines_de_semana_y_festivos():
    days = working_days(date(2030, 3, 8), date(2030, 3, 12), {date(2030, 3, 11)})
    assert days == [date(2030, 3, 8), date(2030, 3, 12)]


async def test_crear_iniciativa_con_tareas_las_reparte_y_asigna(admin_client, db_session):
    project = await _project(db_session)
    owner = await _user(db_session)
    response = await admin_client.post(f"/api/projects/{project.id}/phases", json={
        "name": "  Migración  ",
        "start_date": "2030-03-04",
        "due_date": "2030-03-15",
        "color": "purple",
        "owner_id": owner.id,
        "task_titles": ["Mapa de redirecciones", "", "Subir 301", "Revisar logs", "Informe"],
    })
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["name"] == "Migración"
    assert (body["color"], body["owner_name"], body["phase_type"]) == ("purple", "Ana Ruiz", "standard")
    assert (body["tasks_created"], body["tasks_scheduled"]) == (4, 4)
    tasks = (await db_session.execute(
        select(Task).where(Task.phase_id == body["id"]).order_by(Task.id)
    )).scalars().all()
    assert [t.title for t in tasks] == ["Mapa de redirecciones", "Subir 301", "Revisar logs", "Informe"]
    assert [t.scheduled_date for t in tasks] == [
        date(2030, 3, 4), date(2030, 3, 6), date(2030, 3, 11), date(2030, 3, 13),
    ]
    assert {(t.assigned_to, t.client_id, t.project_id) for t in tasks} == {(owner.id, project.client_id, project.id)}
    assert {t.status for t in tasks} == {TaskStatus.pending}


async def test_sin_responsable_las_tareas_van_al_del_proyecto_y_se_puede_no_repartir(admin_client, db_session):
    project = await _project(db_session)
    owner = await _user(db_session)
    project.owner_id = owner.id
    await db_session.flush()
    response = await admin_client.post(f"/api/projects/{project.id}/phases", json={
        "name": "Contenidos", "start_date": "2030-03-04", "due_date": "2030-03-29",
        "task_titles": ["Artículo 1"], "distribute_tasks": False,
    })
    assert response.status_code == 201, response.text
    task = (await db_session.execute(select(Task).where(Task.phase_id == response.json()["id"]))).scalar_one()
    assert (task.assigned_to, task.scheduled_date) == (owner.id, None)


async def test_hito_es_un_solo_dia_y_va_al_final(admin_client, db_session):
    project = await _project(db_session)
    first = await admin_client.post(f"/api/projects/{project.id}/phases", json={"name": "Kickoff", "due_date": "2030-03-04"})
    hito = await admin_client.post(f"/api/projects/{project.id}/phases", json={
        "name": "Lanzamiento", "phase_type": "milestone", "start_date": "2030-01-01", "due_date": "2030-04-01",
    })
    assert hito.status_code == 201, hito.text
    body = hito.json()
    assert body["start_date"] == body["due_date"] == "2030-04-01T00:00:00"
    assert body["order_index"] == first.json()["order_index"] + 1
    # Un hito no reparte tareas.
    distributed = await admin_client.post(f"/api/projects/phases/{body['id']}/distribute", json={})
    assert distributed.status_code == 422


@pytest.mark.parametrize("payload", [
    {"name": "X", "start_date": "2030-03-10", "due_date": "2030-03-01"},
    {"name": "X", "color": "fucsia"},
    {"name": "   "},
    {"name": "X", "task_titles": ["Tarea"]},  # repartir sin fecha de fin
])
async def test_rechaza_datos_invalidos(admin_client, db_session, payload):
    project = await _project(db_session)
    response = await admin_client.post(f"/api/projects/{project.id}/phases", json=payload)
    assert response.status_code == 422, response.text
    assert await db_session.scalar(select(ProjectPhase.id).where(ProjectPhase.project_id == project.id)) is None


async def test_repartir_despues_empieza_hoy_y_respeta_lo_planificado(admin_client, db_session):
    project = await _project(db_session)
    phase = ProjectPhase(name="SEO técnico", project_id=project.id, order_index=0,
                         start_date=date(2030, 2, 1), due_date=date(2030, 3, 8))
    db_session.add(phase)
    await db_session.flush()
    planned = Task(title="Ya planificada", project_id=project.id, phase_id=phase.id, client_id=project.client_id,
                   scheduled_date=date(2030, 3, 20))
    done = Task(title="Hecha", project_id=project.id, phase_id=phase.id, client_id=project.client_id,
                status=TaskStatus.completed)
    loose = [Task(title=f"Suelta {i}", project_id=project.id, phase_id=phase.id, client_id=project.client_id)
             for i in range(3)]
    db_session.add_all([planned, done, *loose])
    await db_session.flush()

    response = await admin_client.post(f"/api/projects/phases/{phase.id}/distribute", json={})
    assert response.status_code == 200, response.text
    assert response.json() == {"phase_id": phase.id, "scheduled": 3,
                               "first_day": "2030-03-04", "last_day": "2030-03-07"}
    for task in (planned, done, *loose):
        await db_session.refresh(task)
    assert [t.scheduled_date for t in loose] == [date(2030, 3, 4), date(2030, 3, 5), date(2030, 3, 7)]
    assert planned.scheduled_date == date(2030, 3, 20)
    assert done.scheduled_date is None

    again = await admin_client.post(f"/api/projects/phases/{phase.id}/distribute", json={"include_scheduled": True})
    assert again.json()["scheduled"] == 4


async def test_repartir_una_iniciativa_terminada_avisa(admin_client, db_session):
    project = await _project(db_session)
    phase = ProjectPhase(name="Vieja", project_id=project.id, order_index=0,
                         start_date=date(2030, 1, 1), due_date=date(2030, 2, 1))
    db_session.add(phase)
    await db_session.flush()
    db_session.add(Task(title="T", project_id=project.id, phase_id=phase.id, client_id=project.client_id))
    await db_session.flush()
    response = await admin_client.post(f"/api/projects/phases/{phase.id}/distribute", json={})
    assert response.status_code == 422
    assert "terminado" in response.json()["detail"]


async def test_editar_personaliza_y_pasar_a_hito_iguala_fechas(admin_client, db_session):
    project = await _project(db_session)
    owner = await _user(db_session)
    created = (await admin_client.post(f"/api/projects/{project.id}/phases", json={
        "name": "Auditoría", "start_date": "2030-03-04", "due_date": "2030-03-15",
    })).json()
    assert created["show_in_week"] is True and created["color"] is None

    edited = await admin_client.put(f"/api/projects/phases/{created['id']}", json={
        "color": "teal", "owner_id": owner.id, "show_in_week": False, "name": "Auditoría SEO",
    })
    assert edited.status_code == 200, edited.text
    assert (edited.json()["color"], edited.json()["owner_name"], edited.json()["show_in_week"]) == ("teal", "Ana Ruiz", False)

    milestone = (await admin_client.put(f"/api/projects/phases/{created['id']}", json={"phase_type": "milestone"})).json()
    assert milestone["start_date"] == milestone["due_date"] == "2030-03-15T00:00:00"

    bad = await admin_client.put(f"/api/projects/phases/{created['id']}",
                                 json={"phase_type": "standard", "start_date": "2030-04-01"})
    assert bad.status_code == 422

    done = (await admin_client.put(f"/api/projects/phases/{created['id']}", json={"status": "completed"})).json()
    assert done["completed_at"] is not None
    reopened = (await admin_client.put(f"/api/projects/phases/{created['id']}", json={"status": "in_progress"})).json()
    assert reopened["completed_at"] is None

    detail = (await admin_client.get(f"/api/projects/{project.id}")).json()
    assert detail["phases"][0]["color"] == "teal"
    grouped = (await admin_client.get(f"/api/projects/{project.id}/tasks")).json()
    assert grouped["phases"][0]["phase"]["owner_name"] == "Ana Ruiz"


async def test_semana_trae_lo_que_toca_el_tramo_de_proyectos_vivos(admin_client, db_session):
    live = await _project(db_session)
    closed = await _project(db_session, status=ProjectStatus.completed)
    rows = [
        ProjectPhase(name="Larga", project_id=live.id, order_index=0, color="blue",
                     start_date=date(2030, 2, 1), due_date=date(2030, 4, 1)),
        ProjectPhase(name="Hito", project_id=live.id, order_index=1, phase_type=PhaseType.milestone,
                     start_date=date(2030, 3, 6), due_date=date(2030, 3, 6)),
        ProjectPhase(name="Sólo fin", project_id=live.id, order_index=2, due_date=date(2030, 3, 8)),
        ProjectPhase(name="Oculta", project_id=live.id, order_index=3, show_in_week=False,
                     start_date=date(2030, 3, 4), due_date=date(2030, 3, 8)),
        ProjectPhase(name="Fuera", project_id=live.id, order_index=4,
                     start_date=date(2030, 3, 11), due_date=date(2030, 3, 15)),
        ProjectPhase(name="Sin fechas", project_id=live.id, order_index=5),
        ProjectPhase(name="Cerrado", project_id=closed.id, order_index=0,
                     start_date=date(2030, 3, 4), due_date=date(2030, 3, 8)),
    ]
    db_session.add_all(rows)
    await db_session.flush()
    db_session.add_all([
        Task(title="a", project_id=live.id, phase_id=rows[0].id, client_id=live.client_id),
        Task(title="b", project_id=live.id, phase_id=rows[0].id, client_id=live.client_id, status=TaskStatus.completed),
    ])
    await db_session.flush()

    response = await admin_client.get("/api/projects/phases/calendar",
                                      params={"date_from": "2030-03-04", "date_to": "2030-03-08"})
    assert response.status_code == 200, response.text
    items = response.json()
    assert [i["name"] for i in items] == ["Larga", "Hito", "Sólo fin"]
    larga = items[0]
    assert (larga["color"], larga["open_tasks"], larga["total_tasks"]) == ("blue", 1, 2)
    assert larga["client_name"] == (await db_session.get(Client, live.client_id)).name
    assert items[2]["start_date"] == items[2]["due_date"] == "2030-03-08"

    too_long = await admin_client.get("/api/projects/phases/calendar",
                                      params={"date_from": "2030-01-01", "date_to": "2030-06-01"})
    assert too_long.status_code == 422


async def test_permisos(make_member_client, db_session):
    project = await _project(db_session)
    reader = await make_member_client([("projects", True, False)])
    assert (await reader.get("/api/projects/phases/calendar",
                             params={"date_from": "2030-03-04", "date_to": "2030-03-08"})).status_code == 200
    assert (await reader.post(f"/api/projects/{project.id}/phases", json={"name": "X"})).status_code == 403

    # Escribe proyectos pero no tareas: la fase sí, las tareas con ella no.
    writer = await make_member_client([("projects", True, True), ("tasks", True, False)])
    ok = await writer.post(f"/api/projects/{project.id}/phases", json={"name": "Sin tareas"})
    assert ok.status_code == 201, ok.text
    denied = await writer.post(f"/api/projects/{project.id}/phases", json={
        "name": "Con tareas", "start_date": "2030-03-04", "due_date": "2030-03-08", "task_titles": ["T"],
    })
    assert denied.status_code == 403
    names = (await db_session.execute(
        select(ProjectPhase.name).where(ProjectPhase.project_id == project.id)
    )).scalars().all()
    assert names == ["Sin tareas"]
