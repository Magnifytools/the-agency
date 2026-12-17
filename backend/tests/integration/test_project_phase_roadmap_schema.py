"""Hoja de ruta: columnas aditivas en project_phases. Las fases existentes
quedan sin color ni responsable y visibles en la Semana; sólo admite la paleta."""
import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from backend.db.models import Base
from backend.startup import deployment_schema, schema_baseline
from backend.startup.project_phase_roadmap_schema import MIGRATION
from backend.startup.schema_runner import run_schema_migrations

pytestmark = pytest.mark.integration


async def reset(engine):
    async with engine.begin() as conn:
        await conn.execute(text("DROP SCHEMA public CASCADE"))
        await conn.execute(text("CREATE SCHEMA public"))


@pytest_asyncio.fixture(autouse=True)
async def published_previous(engine):
    await reset(engine)
    prior = deployment_schema.MIGRATIONS[:deployment_schema.MIGRATIONS.index(MIGRATION)]
    await run_schema_migrations(engine, prior, schema_baseline.preflight)
    async with engine.begin() as conn:
        await conn.execute(text("""
            INSERT INTO clients (id,name,contract_type,status,currency,is_internal,is_intermediary_deal,created_at,updated_at)
            VALUES (1,'Cigarral','monthly','active','EUR',false,false,'2026-01-01','2026-01-02')
        """))
        await conn.execute(text("""
            INSERT INTO projects (id,name,client_id,status,progress_percent,is_recurring,created_at,updated_at)
            VALUES (1,'Web',1,'active',0,false,'2026-01-01','2026-01-02')
        """))
        await conn.execute(text("""
            INSERT INTO project_phases (id,name,order_index,phase_type,status,project_id,due_date,created_at,updated_at)
            VALUES (1,'Auditoría',0,'standard','pending',1,'2026-02-01','2026-01-01','2026-01-02')
        """))
    yield
    await reset(engine)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(text("CREATE UNIQUE INDEX uq_time_entries_active_timer ON time_entries(user_id) WHERE minutes IS NULL"))


def test_va_despues_de_la_foto_de_kpis():
    from backend.startup.digest_kpi_snapshot_schema import MIGRATION as DIGEST_KPI_SNAPSHOT
    migrations = deployment_schema.MIGRATIONS
    assert migrations.index(MIGRATION) == migrations.index(DIGEST_KPI_SNAPSHOT) + 1
    assert MIGRATION.version == "20261216_project_phase_roadmap_v1"


async def test_upgrade_twice_keeps_phases_untouched(engine):
    async with engine.connect() as conn:
        before = await conn.scalar(text("SELECT to_jsonb(p) FROM project_phases p WHERE id=1"))
    await deployment_schema.migrate_schema(engine)
    await deployment_schema.migrate_schema(engine)
    await deployment_schema.check_deployment_ready(engine)
    async with engine.connect() as conn:
        after = await conn.scalar(text(
            "SELECT to_jsonb(p) - 'color' - 'owner_id' - 'show_in_week' FROM project_phases p WHERE id=1"
        ))
        assert after == before
        row = (await conn.execute(text(
            "SELECT color, owner_id, show_in_week FROM project_phases WHERE id=1"
        ))).one()
        assert tuple(row) == (None, None, True)


async def test_solo_admite_la_paleta(engine):
    await deployment_schema.migrate_schema(engine)
    async with engine.begin() as conn:
        await conn.execute(text("UPDATE project_phases SET color='teal' WHERE id=1"))
    with pytest.raises(IntegrityError):
        async with engine.begin() as conn:
            await conn.execute(text("UPDATE project_phases SET color='fucsia' WHERE id=1"))
