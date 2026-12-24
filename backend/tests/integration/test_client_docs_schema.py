"""El paso de la documentación del cliente es aditivo, idempotente y su contrato se verifica."""
import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from backend.db.models import Base
from backend.startup import deployment_schema, schema_baseline
from backend.startup.client_docs_schema import MIGRATION, verify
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
            VALUES (5,'Sage','monthly','active','EUR',false,false,'2026-01-01','2026-01-02')
        """))
    yield
    await reset(engine)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(text("CREATE UNIQUE INDEX uq_time_entries_active_timer ON time_entries(user_id) WHERE minutes IS NULL"))


async def _through_this_step(engine):
    plan = deployment_schema.MIGRATIONS[:deployment_schema.MIGRATIONS.index(MIGRATION) + 1]
    await run_schema_migrations(engine, plan, schema_baseline.preflight)


async def test_upgrade_twice_and_checks_hold(engine):
    await _through_this_step(engine)
    await _through_this_step(engine)
    async with engine.begin() as conn:
        await conn.execute(text("INSERT INTO client_doc_entries (client_id, kind, title, body) VALUES (5, 'note', 'Tono', 'De tú')"))
        assert await conn.scalar(text("SELECT topic FROM client_doc_entries")) == "General"
        await conn.execute(text("UPDATE clients SET drive_url='https://drive.google.com/drive/folders/abc' WHERE id=5"))
    for bad in (
        "INSERT INTO client_doc_entries (client_id, kind, title, body) VALUES (5, 'note', ' ', 'x')",
        "INSERT INTO client_doc_entries (client_id, kind, title) VALUES (5, 'note', 'Sin texto')",
        "INSERT INTO client_doc_entries (client_id, kind, title, url) VALUES (5, 'link', 'x', 'javascript:alert(1)')",
        "INSERT INTO client_doc_entries (client_id, kind, title, body) VALUES (5, 'file', 'x', 'x')",
        "UPDATE clients SET drive_url='https://example.com/drive' WHERE id=5",
    ):
        with pytest.raises(IntegrityError):
            async with engine.begin() as conn:
                await conn.execute(text(bad))


async def test_deleting_the_client_takes_its_docs(engine):
    await _through_this_step(engine)
    async with engine.begin() as conn:
        await conn.execute(text("INSERT INTO client_doc_entries (client_id, kind, title, url) VALUES (5, 'link', 'Web', 'https://sage.test')"))
        await conn.execute(text("DELETE FROM clients WHERE id=5"))
        assert await conn.scalar(text("SELECT count(*) FROM client_doc_entries")) == 0


@pytest.mark.parametrize("damage", [
    "ALTER TABLE client_doc_entries ALTER COLUMN title TYPE VARCHAR(100)",
    "ALTER TABLE client_doc_entries DROP CONSTRAINT client_doc_entries_client_id_fkey",
    "ALTER TABLE client_doc_entries DROP CONSTRAINT ck_client_doc_entries_content",
    "ALTER TABLE client_documents DROP COLUMN topic",
    "ALTER TABLE clients DROP CONSTRAINT ck_clients_drive_url",
])
async def test_drift_is_rejected(engine, damage):
    await _through_this_step(engine)
    async with engine.begin() as conn:
        await conn.execute(text(damage))
        with pytest.raises(RuntimeError):
            await verify(conn)
