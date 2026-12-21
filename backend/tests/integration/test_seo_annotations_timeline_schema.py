"""Notas del cronograma: columnas aditivas en seo_annotations. Las notas que ya
había quedan como un día, en «Web y plantillas» y comprobadas."""
import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from backend.db.models import Base
from backend.startup import deployment_schema, schema_baseline
from backend.startup.schema_runner import run_schema_migrations
from backend.startup.seo_annotations_timeline_schema import MIGRATION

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
            VALUES (1,'Crono','monthly','active','EUR',false,false,'2026-01-01','2026-01-02')
        """))
        await conn.execute(text("""
            INSERT INTO seo_annotations (id,client_id,date,text) VALUES (1,1,'2026-10-05','Migración de la web')
        """))
    yield
    await reset(engine)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(text("CREATE UNIQUE INDEX uq_time_entries_active_timer ON time_entries(user_id) WHERE minutes IS NULL"))


def test_va_despues_de_google_business():
    from backend.startup.google_business_schema import MIGRATION as GOOGLE_BUSINESS
    migrations = deployment_schema.MIGRATIONS
    assert migrations.index(MIGRATION) == migrations.index(GOOGLE_BUSINESS) + 1
    assert MIGRATION.version == "20261221_seo_annotations_timeline_v1"


async def test_subida_conserva_las_notas_y_les_da_valores_por_defecto(engine):
    async with engine.connect() as conn:
        before = await conn.scalar(text("SELECT to_jsonb(a) FROM seo_annotations a WHERE id=1"))
    await deployment_schema.migrate_schema(engine)
    await deployment_schema.migrate_schema(engine)
    await deployment_schema.check_deployment_ready(engine)
    async with engine.connect() as conn:
        after = await conn.scalar(text(
            "SELECT to_jsonb(a) - 'end_date' - 'lane' - 'certainty' FROM seo_annotations a WHERE id=1"
        ))
        assert after == before
        row = (await conn.execute(text("SELECT end_date, lane, certainty FROM seo_annotations WHERE id=1"))).one()
        assert tuple(row) == (None, "web", "confirmed")


@pytest.mark.parametrize("values", [
    "lane='inventada'", "certainty='quizá'", "end_date='2026-10-01'",
])
async def test_los_checks_rechazan_valores_fuera_de_la_lista(engine, values):
    await deployment_schema.migrate_schema(engine)
    async with engine.connect() as conn:
        with pytest.raises(IntegrityError):
            await conn.execute(text(f"UPDATE seo_annotations SET {values} WHERE id=1"))


async def test_instalacion_limpia(engine):
    await reset(engine)
    await deployment_schema.migrate_schema(engine)
    await deployment_schema.check_deployment_ready(engine)
    async with engine.connect() as conn:
        checks = set((await conn.execute(text(
            "SELECT conname FROM pg_constraint WHERE conrelid='public.seo_annotations'::regclass AND contype='c'"
        ))).scalars().all())
    assert {"ck_seo_annotations_lane", "ck_seo_annotations_certainty", "ck_seo_annotations_end_date"} <= checks
