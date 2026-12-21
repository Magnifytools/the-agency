"""Paso aditivo: notas del cronograma SEO.

Las notas de Control SEO (``seo_annotations``) ganan ``end_date`` (un tramo en
vez de un día; NULL = un día), ``lane`` (fila del cronograma; las existentes
quedan en «Web y plantillas») y ``certainty`` (comprobado, sospecha o «lo vi ese
día, no sé desde cuándo»; las existentes, comprobado).
"""
import hashlib
import json
from pathlib import Path

from sqlalchemy import text

from backend.startup.schema_runner import Migration

_BYTES = (Path(__file__).with_name("schema_versions") / "seo_annotations_timeline_v1.json").read_bytes()
CONTRACT = json.loads(_BYTES)


async def apply(conn):
    for statement in CONTRACT["statements"]:
        await conn.execute(text(statement))
    await verify(conn)


async def verify(conn):
    rows = (await conn.execute(text("""
        SELECT column_name, udt_name, is_nullable, character_maximum_length
        FROM information_schema.columns
        WHERE table_schema='public' AND table_name='seo_annotations'
    """))).mappings().all()
    columns = {r["column_name"]: [r["udt_name"], r["is_nullable"] == "YES", r["character_maximum_length"]]
               for r in rows}
    for name, expected in CONTRACT["columns"].items():
        if columns.get(name) != expected:
            raise RuntimeError(f"Unsupported schema: seo_annotations.{name}")
    checks = set((await conn.execute(text("""
        SELECT conname FROM pg_constraint
        WHERE conrelid='public.seo_annotations'::regclass AND contype='c'
    """))).scalars().all())
    missing = [name for name in CONTRACT["checks"] if name not in checks]
    if missing:
        raise RuntimeError(f"Unsupported schema: seo_annotations {', '.join(missing)}")


MIGRATION = Migration(CONTRACT["version"], hashlib.sha256(_BYTES).hexdigest(), apply, verify)
