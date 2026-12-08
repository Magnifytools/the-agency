"""El paso de Engine v1 es aditivo, idempotente y su contrato se verifica."""
import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from backend.db.models import Base
from backend.startup import deployment_schema, schema_baseline
from backend.startup.engine_integration_schema import MIGRATION, verify
from backend.startup.schema_runner import run_schema_migrations

pytestmark = pytest.mark.integration

FIT = "7a83db12-0000-4000-8000-000000000001"
SNAPSHOT = (f"INSERT INTO client_engine_snapshots (client_id, engine_client_id, summary, fetched_at) "
            f"VALUES (5, '{FIT}', '{{}}', now())")
ALERT = ("INSERT INTO client_engine_alerts (client_id, alert_id, type, severity, title, detected_at, last_seen_at) "
         "VALUES (5, 'decay:1', 'decay_drop', 'high', 'Caída', now(), now())")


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
            VALUES (5,'Fit','monthly','active','EUR',false,false,'2026-01-01','2026-01-02'),
                   (6,'Sage','monthly','active','EUR',false,false,'2026-01-01','2026-01-02')
        """))
    yield
    await reset(engine)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(text("CREATE UNIQUE INDEX uq_time_entries_active_timer ON time_entries(user_id) WHERE minutes IS NULL"))


async def _through_this_step(engine):
    plan = deployment_schema.MIGRATIONS[:deployment_schema.MIGRATIONS.index(MIGRATION) + 1]
    await run_schema_migrations(engine, plan, schema_baseline.preflight)


async def test_es_un_paso_publicado():
    # Ya no es el último: le sigue la retirada de The Engine (otra cosa).
    assert MIGRATION in deployment_schema.MIGRATIONS
    assert MIGRATION.version == "20261128_engine_integration_v1"


async def test_upgrade_twice_keeps_existing_clients_and_checks_hold(engine):
    await _through_this_step(engine)
    await _through_this_step(engine)
    async with engine.begin() as conn:
        assert await conn.scalar(text("SELECT count(*) FROM clients WHERE engine_client_id IS NULL")) == 2
        await conn.execute(text(f"UPDATE clients SET engine_client_id='{FIT}', "
                                f"engine_url='https://engine.magnifytools.com/?client={FIT}' WHERE id=5"))
        await conn.execute(text(SNAPSHOT))
        await conn.execute(text(ALERT))
    for bad in (
        # Un cliente de Engine por cliente de The Agency.
        f"UPDATE clients SET engine_client_id='{FIT}' WHERE id=6",
        # Enlace sin id, o que no es http(s).
        "UPDATE clients SET engine_url='https://engine.magnifytools.com/' WHERE id=6",
        "UPDATE clients SET engine_url='javascript:alert(1)' WHERE id=5",
        "UPDATE client_engine_snapshots SET open_alerts=-1",
        # Una alerta por id y cliente; sin foto no hay alertas.
        ALERT,
        ALERT.replace("VALUES (5,", "VALUES (6,"),
    ):
        with pytest.raises(IntegrityError):
            async with engine.begin() as conn:
                await conn.execute(text(bad))


async def test_borrar_la_foto_o_el_cliente_se_lleva_las_alertas(engine):
    await _through_this_step(engine)
    async with engine.begin() as conn:
        await conn.execute(text(SNAPSHOT))
        await conn.execute(text(ALERT))
        await conn.execute(text("DELETE FROM client_engine_snapshots WHERE client_id=5"))
        assert await conn.scalar(text("SELECT count(*) FROM client_engine_alerts")) == 0
        await conn.execute(text(SNAPSHOT))
        await conn.execute(text(ALERT))
        await conn.execute(text("DELETE FROM clients WHERE id=5"))
        assert await conn.scalar(text("SELECT count(*) FROM client_engine_snapshots")) == 0
        assert await conn.scalar(text("SELECT count(*) FROM client_engine_alerts")) == 0


async def test_el_esquema_del_orm_cumple_el_contrato(engine):
    """Una base creada desde el ORM (la de los tests) pasa la verificación del paso."""
    await reset(engine)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await verify(conn)


@pytest.mark.parametrize("damage", [
    "ALTER TABLE clients DROP CONSTRAINT uq_clients_engine_client_id",
    "ALTER TABLE clients DROP CONSTRAINT ck_clients_engine_url",
    "ALTER TABLE clients ALTER COLUMN engine_url TYPE VARCHAR(200)",
    "ALTER TABLE client_engine_snapshots ALTER COLUMN fetched_at TYPE TIMESTAMP",
    "ALTER TABLE client_engine_alerts DROP CONSTRAINT client_engine_alerts_client_id_fkey",
    "ALTER TABLE client_engine_alerts ALTER COLUMN resolved_at SET NOT NULL",
])
async def test_drift_is_rejected(engine, damage):
    await _through_this_step(engine)
    async with engine.begin() as conn:
        await conn.execute(text(damage))
        with pytest.raises(RuntimeError):
            await verify(conn)
