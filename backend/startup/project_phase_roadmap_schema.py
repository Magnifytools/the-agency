"""Paso aditivo: hoja de ruta del proyecto (iniciativas e hitos).

Las iniciativas e hitos son las fases de siempre (``project_phases``). Se añade
lo que hace falta para personalizarlas y verlas en la Semana de Tareas:
``color`` (paleta cerrada, NULL = color por estado), ``owner_id`` (responsable;
recibe las tareas que se crean con la iniciativa) y ``show_in_week`` (DEFAULT
true: las fases existentes también salen en la Semana si tienen fechas).
"""
import hashlib
import json
from pathlib import Path

from sqlalchemy import text

from backend.startup.schema_runner import Migration

_BYTES = (Path(__file__).with_name("schema_versions") / "project_phase_roadmap_v1.json").read_bytes()
CONTRACT = json.loads(_BYTES)


async def apply(conn):
    for statement in CONTRACT["statements"]:
        await conn.execute(text(statement))
    await verify(conn)


async def verify(conn):
    rows = (await conn.execute(text("""
        SELECT column_name, udt_name, is_nullable, character_maximum_length
        FROM information_schema.columns
        WHERE table_schema='public' AND table_name='project_phases'
    """))).mappings().all()
    columns = {r["column_name"]: [r["udt_name"], r["is_nullable"] == "YES", r["character_maximum_length"]]
               for r in rows}
    for name, expected in CONTRACT["columns"].items():
        if columns.get(name) != expected:
            raise RuntimeError(f"Unsupported schema: project_phases.{name}")
    indexes = set((await conn.execute(text("""
        SELECT indexname FROM pg_indexes
        WHERE schemaname='public' AND tablename='project_phases'
    """))).scalars().all())
    missing = [name for name in CONTRACT["indexes"] if name not in indexes]
    checks = set((await conn.execute(text("""
        SELECT conname FROM pg_constraint
        WHERE conrelid='public.project_phases'::regclass AND contype='c'
    """))).scalars().all())
    missing += [name for name in CONTRACT["checks"] if name not in checks]
    if missing:
        raise RuntimeError(f"Unsupported schema: project_phases {', '.join(missing)}")


MIGRATION = Migration(CONTRACT["version"], hashlib.sha256(_BYTES).hexdigest(), apply, verify)
