"""Paso aditivo: tipo de informe del cliente (pestaña Métricas e informe mensual).

``clients.report_profile`` (nullable): ``local`` (con ficha de Google),
``leads`` (captación), ``ecommerce`` o ``content`` (contenidos/medio). Decide
qué métricas clave enseña la pestaña Métricas. Sin valor = sin definir.
"""
import hashlib
import json
from pathlib import Path

from sqlalchemy import text

from backend.startup.schema_runner import Migration

_BYTES = (Path(__file__).with_name("schema_versions") / "client_report_profile_v1.json").read_bytes()
CONTRACT = json.loads(_BYTES)


async def apply(conn):
    for statement in CONTRACT["statements"]:
        await conn.execute(text(statement))
    await verify(conn)


async def verify(conn):
    rows = (await conn.execute(text("""
        SELECT column_name, udt_name, is_nullable, character_maximum_length
        FROM information_schema.columns
        WHERE table_schema='public' AND table_name='clients'
    """))).mappings().all()
    columns = {r["column_name"]: [r["udt_name"], r["is_nullable"] == "YES", r["character_maximum_length"]]
               for r in rows}
    for name, expected in CONTRACT["columns"].items():
        if columns.get(name) != expected:
            raise RuntimeError(f"Unsupported schema: clients.{name}")
    present = set((await conn.execute(text("""
        SELECT conname FROM pg_constraint
        WHERE conrelid='public.clients'::regclass AND contype='c'
    """))).scalars().all())
    missing = [name for name in CONTRACT["checks"] if name not in present]
    if missing:
        raise RuntimeError(f"Unsupported schema: clients checks {', '.join(missing)}")


MIGRATION = Migration(CONTRACT["version"], hashlib.sha256(_BYTES).hexdigest(), apply, verify)
