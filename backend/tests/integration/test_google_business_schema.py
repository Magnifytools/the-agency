"""Las tablas de Google Business son aditivas y llegan vacías."""
import pytest
import pytest_asyncio
from sqlalchemy import text

from backend.db.models import Base
from backend.startup import deployment_schema, schema_baseline
from backend.startup.google_business_schema import MIGRATION, apply, verify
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
    yield
    await reset(engine)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(text("CREATE UNIQUE INDEX uq_time_entries_active_timer ON time_entries(user_id) WHERE minutes IS NULL"))


def test_esta_en_el_plan_tras_la_hoja_de_ruta():
    plan = deployment_schema.MIGRATIONS
    assert plan.index(MIGRATION) > plan.index(deployment_schema.PROJECT_PHASE_ROADMAP_MIGRATION)
    assert MIGRATION.version == "20261210_google_business_v1"


async def test_upgrade_twice_and_ready(engine):
    await deployment_schema.migrate_schema(engine)
    await deployment_schema.migrate_schema(engine)
    await deployment_schema.check_deployment_ready(engine)
    async with engine.connect() as conn:
        for table in ("gbp_connections", "client_gbp_locations", "gbp_location_sync", "gbp_daily",
                      "gbp_keyword_monthly"):
            assert await conn.scalar(text(f"SELECT count(*) FROM {table}")) == 0


async def test_apply_es_idempotente(engine):
    async with engine.begin() as conn:
        await apply(conn)
        await apply(conn)
        await verify(conn)


async def test_instalacion_limpia(engine):
    await reset(engine)
    await deployment_schema.migrate_schema(engine)
    await deployment_schema.check_deployment_ready(engine)


async def test_el_orm_coincide_con_el_contrato(engine):
    await reset(engine)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await verify(conn)


async def test_el_token_va_cifrado_y_el_mes_es_dia_1(engine):
    await deployment_schema.migrate_schema(engine)
    async with engine.connect() as conn:
        with pytest.raises(Exception):
            await conn.execute(text(
                "INSERT INTO gbp_connections (refresh_token, status) VALUES ('en-claro', 'connected')"))
        await conn.rollback()
        with pytest.raises(Exception):
            await conn.execute(text(
                "INSERT INTO gbp_keyword_monthly (location_name, month, keyword, impressions) "
                "VALUES ('locations/1', '2026-11-02', 'x', 3)"))
