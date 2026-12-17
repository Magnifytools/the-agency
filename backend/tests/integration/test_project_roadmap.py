"""Hoja de ruta del proyecto: iniciativas e hitos, reparto de tareas y Semana."""
from datetime import date, datetime
from uuid import uuid4

import pytest
from sqlalchemy import func, select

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


def test_shifted_day_mueve_salta_fines_de_semana_y_encaja_en_el_tramo():
    from backend.services.project_roadmap import shifted_day

    def weekday(d):
        return d.weekday() < 5
    # +5 días desde el jueves 7 cae en martes 12.
    assert shifted_day(date(2030, 3, 7), delta=5, lo=None, hi=None, is_working=weekday) == date(2030, 3, 12)
    # +2 desde el jueves cae en sábado: al lunes.
    assert shifted_day(date(2030, 3, 7), delta=2, lo=None, hi=None, is_working=weekday) == date(2030, 3, 11)
    # -4 desde el miércoles 13 cae en sábado 9: al viernes 8.
    assert shifted_day(date(2030, 3, 13), delta=-4, lo=None, hi=None, is_working=weekday) == date(2030, 3, 8)
    # Fuera del tramo: entra por el borde más cercano (laborable).
    assert shifted_day(date(2030, 3, 20), delta=0, lo=date(2030, 3, 4), hi=date(2030, 3, 10), is_working=weekday) == date(2030, 3, 8)
    assert shifted_day(date(2030, 3, 1), delta=0, lo=date(2030, 3, 2), hi=date(2030, 3, 10), is_working=weekday) == date(2030, 3, 4)
    # Tramo sin laborables: no cabe.
    assert shifted_day(date(2030, 3, 1), delta=0, lo=date(2030, 3, 9), hi=date(2030, 3, 10), is_working=weekday) is None


async def _phase_with_tasks(db_session, project, days, *, start=date(2030, 3, 4), due=date(2030, 3, 15)):
    phase = ProjectPhase(name="Migración", project_id=project.id, order_index=0,
                         start_date=datetime.combine(start, datetime.min.time()),
                         due_date=datetime.combine(due, datetime.min.time()))
    db_session.add(phase)
    await db_session.flush()
    tasks = [Task(title=f"T{i}", project_id=project.id, phase_id=phase.id, client_id=project.client_id,
                  scheduled_date=day) for i, day in enumerate(days)]
    db_session.add_all(tasks)
    await db_session.flush()
    return phase, tasks


async def test_mover_la_iniciativa_mueve_sus_tareas(admin_client, db_session):
    project = await _project(db_session)
    phase, tasks = await _phase_with_tasks(db_session, project, [date(2030, 3, 4), date(2030, 3, 7), date(2030, 3, 1), None])
    response = await admin_client.put(f"/api/projects/phases/{phase.id}",
                                      json={"start_date": "2030-03-11", "due_date": "2030-03-22"})
    assert response.status_code == 200, response.text
    assert response.json()["tasks_moved"] == 2
    for task in tasks:
        await db_session.refresh(task)
    # Una semana después; la del pasado (1 mar) y la sin día no se tocan.
    assert [t.scheduled_date for t in tasks] == [date(2030, 3, 11), date(2030, 3, 14), date(2030, 3, 1), None]


async def test_acortar_mete_dentro_las_que_quedan_fuera_y_se_puede_no_mover(admin_client, db_session):
    project = await _project(db_session)
    phase, tasks = await _phase_with_tasks(db_session, project, [date(2030, 3, 5), date(2030, 3, 14)])
    short = await admin_client.put(f"/api/projects/phases/{phase.id}", json={"due_date": "2030-03-08"})
    assert short.json()["tasks_moved"] == 1
    for task in tasks:
        await db_session.refresh(task)
    assert [t.scheduled_date for t in tasks] == [date(2030, 3, 5), date(2030, 3, 8)]

    kept = await admin_client.put(f"/api/projects/phases/{phase.id}",
                                  json={"start_date": "2030-04-01", "due_date": "2030-04-05", "move_tasks": False})
    assert kept.json()["tasks_moved"] == 0
    for task in tasks:
        await db_session.refresh(task)
    assert [t.scheduled_date for t in tasks] == [date(2030, 3, 5), date(2030, 3, 8)]


async def test_mover_tareas_pide_escritura_en_tareas(make_member_client, db_session):
    project = await _project(db_session)
    phase, _ = await _phase_with_tasks(db_session, project, [date(2030, 3, 5)])
    writer = await make_member_client([("projects", True, True), ("tasks", True, False)])
    denied = await writer.put(f"/api/projects/phases/{phase.id}", json={"start_date": "2030-03-11", "due_date": "2030-03-22"})
    assert denied.status_code == 403
    ok = await writer.put(f"/api/projects/phases/{phase.id}",
                          json={"start_date": "2030-03-11", "due_date": "2030-03-22", "move_tasks": False})
    assert ok.status_code == 200, ok.text


async def test_vista_previa_del_reparto_salta_los_festivos_del_responsable(admin_client, db_session):
    from backend.db.models import CompanyHoliday
    project = await _project(db_session)
    owner = await _user(db_session)
    project.owner_id = owner.id
    db_session.add(CompanyHoliday(date=date(2030, 3, 5), name="Festivo de prueba", country="ES"))
    await db_session.flush()
    response = await admin_client.get(f"/api/projects/{project.id}/phases/spread-preview", params={
        "count": 3, "start_date": "2030-03-04", "due_date": "2030-03-08",
    })
    assert response.status_code == 200, response.text
    assert response.json() == {"days": ["2030-03-04", "2030-03-06", "2030-03-07"], "problem": None}
    # Y al crear (sin responsable en la iniciativa: el del proyecto) cae igual.
    created = await admin_client.post(f"/api/projects/{project.id}/phases", json={
        "name": "X", "start_date": "2030-03-04", "due_date": "2030-03-08", "task_titles": ["a", "b", "c"],
    })
    days = (await db_session.execute(
        select(Task.scheduled_date).where(Task.phase_id == created.json()["id"]).order_by(Task.id)
    )).scalars().all()
    assert days == [date(2030, 3, 4), date(2030, 3, 6), date(2030, 3, 7)]

    ended = await admin_client.get(f"/api/projects/{project.id}/phases/spread-preview", params={
        "count": 2, "start_date": "2030-01-01", "due_date": "2030-02-01",
    })
    assert ended.json()["days"] == [] and "terminado" in ended.json()["problem"]


async def test_semana_por_persona(admin_client, db_session):
    project = await _project(db_session)
    ana = await _user(db_session)
    other = await _user(db_session)
    mine = ProjectPhase(name="Mía", project_id=project.id, order_index=0, owner_id=ana.id,
                        start_date=datetime(2030, 3, 4), due_date=datetime(2030, 3, 8))
    with_task = ProjectPhase(name="Con tarea mía", project_id=project.id, order_index=1, owner_id=other.id,
                             start_date=datetime(2030, 3, 4), due_date=datetime(2030, 3, 8))
    foreign = ProjectPhase(name="De otro", project_id=project.id, order_index=2, owner_id=other.id,
                           start_date=datetime(2030, 3, 4), due_date=datetime(2030, 3, 8))
    db_session.add_all([mine, with_task, foreign])
    await db_session.flush()
    db_session.add(Task(title="t", project_id=project.id, phase_id=with_task.id, client_id=project.client_id, assigned_to=ana.id))
    await db_session.flush()
    params = {"date_from": "2030-03-04", "date_to": "2030-03-08"}
    everyone = (await admin_client.get("/api/projects/phases/calendar", params=params)).json()
    assert {i["name"] for i in everyone} == {"Mía", "Con tarea mía", "De otro"}
    only_ana = (await admin_client.get("/api/projects/phases/calendar", params={**params, "assigned_to": ana.id})).json()
    assert {i["name"] for i in only_ana} == {"Mía", "Con tarea mía"}


async def test_anadir_tareas_en_texto_a_una_iniciativa_existente(admin_client, db_session):
    project = await _project(db_session)
    owner = await _user(db_session)
    other = await _user(db_session)
    created = (await admin_client.post(f"/api/projects/{project.id}/phases", json={
        "name": "Contenidos", "start_date": "2030-03-04", "due_date": "2030-03-15", "owner_id": owner.id,
    })).json()
    response = await admin_client.post(f"/api/projects/phases/{created['id']}/tasks", json={"tasks": [
        {"title": "Artículo 1", "estimated_minutes": 120},
        {"title": "Artículo 2", "assigned_to": other.id},
    ]})
    assert response.status_code == 201, response.text
    assert response.json() == {"phase_id": created["id"], "created": 2, "scheduled": 2,
                               "first_day": "2030-03-04", "last_day": "2030-03-11"}
    tasks = (await db_session.execute(select(Task).where(Task.phase_id == created["id"]).order_by(Task.id))).scalars().all()
    assert [(t.title, t.assigned_to, t.estimated_minutes) for t in tasks] == [
        ("Artículo 1", owner.id, 120), ("Artículo 2", other.id, None),
    ]

    unscheduled = await admin_client.post(f"/api/projects/phases/{created['id']}/tasks",
                                          json={"tasks": [{"title": "Sin día"}], "distribute": False})
    assert unscheduled.json()["scheduled"] == 0
    assert (await admin_client.post(f"/api/projects/phases/{created['id']}/tasks", json={"tasks": []})).status_code == 422


async def test_pegar_plan_crea_todo_o_nada(admin_client, db_session):
    project = await _project(db_session)
    plan = {"phases": [
        {"name": "Auditoría", "start_date": "2030-03-04", "due_date": "2030-03-15", "color": "blue",
         "tasks": [{"title": "Crawl"}, {"title": "Core Web Vitals", "estimated_minutes": 60}]},
        {"name": "Lanzamiento", "phase_type": "milestone", "due_date": "2030-03-20", "color": "red",
         "tasks": [{"title": "Checklist de salida"}]},
        {"name": "Migración", "start_date": "2030-03-18", "due_date": "2030-04-12"},
    ]}
    response = await admin_client.post(f"/api/projects/{project.id}/phases/plan", json=plan)
    assert response.status_code == 201, response.text
    body = response.json()
    assert [p["name"] for p in body["phases"]] == ["Auditoría", "Lanzamiento", "Migración"]
    assert [p["order_index"] for p in body["phases"]] == [0, 1, 2]
    # Las del hito no se reparten (preparan la fecha).
    assert (body["tasks_created"], body["tasks_scheduled"]) == (3, 2)
    milestone_task = (await db_session.execute(
        select(Task).where(Task.phase_id == body["phases"][1]["id"])
    )).scalar_one()
    assert milestone_task.scheduled_date is None

    bad = dict(plan)
    bad["phases"] = [plan["phases"][0], {"name": "Rota", "start_date": "2030-05-10", "due_date": "2030-05-01"}]
    rejected = await admin_client.post(f"/api/projects/{project.id}/phases/plan", json=bad)
    assert rejected.status_code == 422
    count = await db_session.scalar(select(func.count()).select_from(ProjectPhase).where(ProjectPhase.project_id == project.id))
    assert count == 3


async def test_pegar_plan_con_tareas_pide_escritura_en_tareas(make_member_client, db_session):
    project = await _project(db_session)
    writer = await make_member_client([("projects", True, True), ("tasks", True, False)])
    denied = await writer.post(f"/api/projects/{project.id}/phases/plan", json={"phases": [
        {"name": "A", "start_date": "2030-03-04", "due_date": "2030-03-08", "tasks": [{"title": "t"}]},
    ]})
    assert denied.status_code == 403
    ok = await writer.post(f"/api/projects/{project.id}/phases/plan", json={"phases": [{"name": "A", "due_date": "2030-03-08"}]})
    assert ok.status_code == 201, ok.text
