"""Adjuntos descargables y reintentos de envío sin duplicados."""
import hashlib
import json
from pathlib import Path

from sqlalchemy import text

from backend.startup.schema_indexes import check_unique_indexes
from backend.startup.schema_runner import Migration

_BYTES = (Path(__file__).with_name("schema_versions") / "app_suggestion_files_v1.json").read_bytes()
CONTRACT = json.loads(_BYTES)


async def apply(conn):
    for statement in CONTRACT["statements"]:
        await conn.execute(text(statement))


async def verify(conn):
    check = await conn.scalar(text("""
        SELECT pg_get_constraintdef(oid) FROM pg_constraint
        WHERE conrelid='public.app_suggestion_images'::regclass
          AND conname='ck_app_suggestion_images_type' AND contype='c' AND convalidated
    """))
    if not check or "application/octet-stream" not in check:
        raise RuntimeError("Unsupported schema: app_suggestion_images file types")
    await check_unique_indexes(conn, CONTRACT["unique_indexes"])


MIGRATION = Migration(CONTRACT["version"], hashlib.sha256(_BYTES).hexdigest(), apply, verify)
