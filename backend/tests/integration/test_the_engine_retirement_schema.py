"""Retirada de las columnas de The Engine: sólo esas, y en dos despliegues.

Primer despliegue: el ORM ya no las mapea y P12 sólo las perdona si no están;
la BD las conserva para que el contenedor viejo siga sirviendo en el relevo.
Segundo despliegue: el paso las borra (``DROP COLUMN IF EXISTS``).
"""
import pytest
import pytest_asyncio
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from backend.db.models import Base, Client, Project
from backend.startup import deployment_schema, schema_baseline
from backend.startup.client_docs_schema import CONTRACT as CLIENT_DOCS_CONTRACT
from backend.startup.google_business_schema import CONTRACT as GOOGLE_BUSINESS_CONTRACT
from backend.startup.readiness import check_database_ready
from backend.startup.schema_runner import run_schema_migrations
from backend.startup.the_engine_retirement_schema import (
    MIGRATION, RETIRED_COLUMNS, RETIRED_TABLES, verify,
)
from backend.startup.user_client_access_schema import CONTRACT as USER_ACCESS_CONTRACT

pytestmark = pytest.mark.integration

LEGACY = {
    ("clients", "engine_project_id"), ("clients", "engine_content_count"),
    ("clients", "engine_keyword_count"), ("clients", "engine_avg_position"),
    ("clients", "engine_clicks_30d"), ("clients", "engine_impressions_30d"),
    ("clients", "engine_metrics_synced_at"), ("clients", "engine_summary_data"),
    ("clients", "engine_alerts_data"), ("projects", "engine_project_id"),
}
# Engine v1 (engine_integration_v1) es otra integración y se queda entera.
ENGINE_V1 = {("clients", "engine_client_id"), ("clients", "engine_url")}
# Pasos publicados después de este (aditivos): llegan vacíos.
LATER = {("clients", "report_profile"), ("clients", "drive_url")}
# Tablas nuevas de pasos posteriores (no tocan clients ni projects).
LATER_TABLES = {("digest_kpi_snapshots", c) for c in ("digest_id", "site_url", "payload", "computed_at")} | {
    (table, column) for table, cols in GOOGLE_BUSINESS_CONTRACT["columns"].items() for column in cols
}
# Hoja de ruta (project_phase_roadmap_v1): columnas nuevas en project_phases.
LATER_TABLES |= {("project_phases", c) for c in ("color", "owner_id", "show_in_week")}
# Cronograma de Control SEO (seo_annotations_timeline_v1): columnas nuevas en seo_annotations.
LATER_TABLES |= {("seo_annotations", c) for c in ("end_date", "lane", "certainty")}
# Documentación del cliente (client_docs_v1).
LATER_TABLES |= {("client_doc_entries", c) for c in CLIENT_DOCS_CONTRACT["columns"]["client_doc_entries"]} | {("client_documents", "topic")}
# Acceso limitado por cliente (user_client_access_v1): dos tablas nuevas.
LATER_TABLES |= {(t, c) for t, cols in USER_ACCESS_CONTRACT["columns"].items() for c in cols}
# Adjuntos de sugerencias (app_suggestion_files_v1): clave de reintento.
LATER_TABLES.add(("app_suggestions", "request_id"))


async def reset(engine):
    async with engine.begin() as conn:
        await conn.execute(text("DROP SCHEMA public CASCADE"))
        await conn.execute(text("CREATE SCHEMA public"))


async def columns(conn):
    return {tuple(r) for r in (await conn.execute(text(
        "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public'"
    ))).all()}


async def rows_without_legacy(conn):
    """Cada cliente y proyecto, entero salvo las columnas retiradas."""
    out = {}
    for table in ("clients", "projects"):
        legacy = sorted(c for t, c in LEGACY | LATER if t == table)
        rows = (await conn.execute(text(
            f"SELECT to_jsonb(r) - CAST(:legacy AS text[]) FROM {table} r ORDER BY id"
        ), {"legacy": legacy})).scalars().all()
        out[table] = rows
    return out


@pytest_asyncio.fixture(autouse=True)
async def clean(engine):
    await reset(engine)
    yield
    await reset(engine)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(text("CREATE UNIQUE INDEX uq_time_entries_active_timer ON time_entries(user_id) WHERE minutes IS NULL"))


async def published_with_engine_data(engine):
    """La BD de producción antes del paso: el plan anterior, con datos viejos de The Engine."""
    prior = deployment_schema.MIGRATIONS[:deployment_schema.MIGRATIONS.index(MIGRATION)]
    await run_schema_migrations(engine, prior, schema_baseline.preflight)
    async with engine.begin() as conn:
        # SQL crudo: el ORM ya no conoce estas columnas.
        await conn.execute(text("""
            INSERT INTO clients (id,name,contract_type,status,currency,is_internal,is_intermediary_deal,
                                 created_at,updated_at,engine_project_id,engine_clicks_30d,
                                 engine_summary_data,engine_alerts_data,engine_metrics_synced_at)
            VALUES (1,'Fit Generation','monthly','active','EUR',false,false,'2026-01-01','2026-01-02',
                    7,120,'{"clicks_30d": 120}','[]','2026-11-27T10:00:00+00')
        """))
        await conn.execute(text("""
            INSERT INTO projects (id,name,status,progress_percent,is_recurring,client_id,created_at,updated_at,
                                  engine_project_id)
            VALUES (1,'SEO','active',0,false,1,'2026-01-01','2026-01-02',7)
        """))
        await conn.execute(text("SELECT setval('clients_id_seq', 1), setval('projects_id_seq', 1)"))


def test_contract_only_retires_the_engine_columns():
    assert RETIRED_TABLES == frozenset()
    assert RETIRED_COLUMNS == LEGACY
    assert not ENGINE_V1 & RETIRED_COLUMNS
    assert LEGACY <= schema_baseline.RETIRED_COLUMNS
    # El ORM ya no las mapea; Engine v1, sí.
    mapped = {(t.name, c.name) for t in (Client.__table__, Project.__table__) for c in t.columns}
    assert not LEGACY & mapped
    assert ENGINE_V1 <= mapped


def test_the_drop_is_published_after_the_engine_integration():
    # Paso 2 en MIGRATIONS (después de la integración v1); los pasos posteriores
    # (p. ej. `client_report_profile_v1`) van detrás.
    from backend.startup.engine_integration_schema import MIGRATION as ENGINE_INTEGRATION
    migrations = deployment_schema.MIGRATIONS
    assert migrations.index(MIGRATION) == migrations.index(ENGINE_INTEGRATION) + 1
    assert MIGRATION.version == "20261129_the_engine_retirement_v1"


async def test_new_orm_works_on_the_database_that_still_has_them(engine):
    # El relevo del primer despliegue: ORM sin las columnas, BD con ellas.
    await published_with_engine_data(engine)
    async with engine.connect() as conn:
        for migration in deployment_schema.MIGRATIONS[:deployment_schema.MIGRATIONS.index(MIGRATION)]:
            await migration.verify(conn)
    # El ORM de hoy mapea también columnas de pasos posteriores (aditivos).
    async with engine.begin() as conn:
        for migration in deployment_schema.MIGRATIONS[deployment_schema.MIGRATIONS.index(MIGRATION) + 1:]:
            await migration.apply(conn)
    await check_database_ready(engine)
    async with AsyncSession(engine) as db:
        client = (await db.execute(select(Client).where(Client.id == 1))).scalar_one()
        client.name = "Fit Generation SL"
        db.add(Project(name="Contenidos", client_id=client.id))
        db.add(Client(name="Sage"))
        await db.commit()
    async with engine.connect() as conn:
        assert LEGACY <= await columns(conn)
        # Lo viejo sigue ahí sin tocar hasta el DROP; lo nuevo, a NULL.
        assert (await conn.execute(text(
            "SELECT name, engine_project_id, engine_clicks_30d FROM clients ORDER BY id"
        ))).all() == [("Fit Generation SL", 7, 120), ("Sage", None, None)]
        assert (await conn.execute(text(
            "SELECT name, engine_project_id FROM projects ORDER BY id"
        ))).all() == [("SEO", 7), ("Contenidos", None)]


async def test_p12_forgives_them_only_when_absent(engine):
    await published_with_engine_data(engine)
    async with engine.begin() as conn:
        for table, column in sorted(LEGACY):
            await conn.execute(text(f"ALTER TABLE {table} DROP COLUMN {column}"))
        await schema_baseline._verify_schema(conn)  # retiradas y ausentes: se perdona
        await conn.execute(text("ALTER TABLE clients DROP COLUMN gsc_url"))
        with pytest.raises(RuntimeError, match="missing column clients.gsc_url"):
            await schema_baseline._verify_schema(conn)


async def test_while_present_p12_still_checks_their_shape(engine):
    await published_with_engine_data(engine)
    async with engine.begin() as conn:
        await conn.execute(text("ALTER TABLE clients ALTER COLUMN engine_project_id TYPE TEXT"))
        with pytest.raises(RuntimeError, match="type of clients.engine_project_id"):
            await schema_baseline._verify_schema(conn)


async def test_upgrade_drops_only_those_columns_and_keeps_every_row(engine):
    await published_with_engine_data(engine)
    async with engine.connect() as conn:
        assert LEGACY <= await columns(conn)
        before_columns = await columns(conn)
        before = await rows_without_legacy(conn)
    await deployment_schema.migrate_schema(engine)
    await deployment_schema.migrate_schema(engine)  # repetir no hace nada
    await deployment_schema.check_deployment_ready(engine)
    await check_database_ready(engine)
    async with engine.begin() as conn:
        assert await columns(conn) == (before_columns - LEGACY) | LATER | LATER_TABLES
        assert ENGINE_V1 <= await columns(conn)
        assert await rows_without_legacy(conn) == before
        await MIGRATION.apply(conn)  # idempotente: DROP COLUMN IF EXISTS
        await verify(conn)


async def test_the_orm_reads_and_writes_after_the_drop(engine):
    # El relevo del segundo despliegue: el contenedor del paso 1 tiene este ORM.
    await published_with_engine_data(engine)
    await deployment_schema.migrate_schema(engine)
    async with AsyncSession(engine) as db:
        client = (await db.execute(select(Client).where(Client.id == 1))).scalar_one()
        client.name = "Fit Generation SL"
        db.add(Project(name="Contenidos", client_id=client.id))
        await db.commit()
        names = (await db.execute(select(Project.name).order_by(Project.id))).scalars().all()
        assert names == ["SEO", "Contenidos"]


async def test_fresh_install_reaches_the_same_shape(engine):
    await deployment_schema.migrate_schema(engine)
    await deployment_schema.check_deployment_ready(engine)
    await check_database_ready(engine)
    async with engine.connect() as conn:
        found = await columns(conn)
    assert not LEGACY & found
    assert ENGINE_V1 <= found


async def test_a_retired_column_coming_back_is_rejected(engine):
    await deployment_schema.migrate_schema(engine)
    async with engine.begin() as conn:
        await conn.execute(text("ALTER TABLE projects ADD COLUMN engine_project_id INTEGER"))
        with pytest.raises(RuntimeError, match="retired columns still present: projects.engine_project_id"):
            await verify(conn)
