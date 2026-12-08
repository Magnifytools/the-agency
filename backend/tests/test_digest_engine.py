"""Bloque «SEO (Engine)» del resumen semanal (`services/digest_engine.py`): sin BD ni red."""
from __future__ import annotations

import re
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

from backend.db.models import DigestTone
from backend.schemas.digest import DigestContent, DigestItem, DigestSections
from backend.services import digest_engine
from backend.services.digest_generator import _build_user_prompt
from backend.services.digest_pdf import render_pdf
from backend.services.digest_renderer import (
    render_discord, render_email, render_email_plain, render_slack,
)
from backend.tests.engine_fake import summary_json

ROOT = Path(__file__).resolve().parents[2]
FETCHED = datetime(2026, 11, 28, 12, 0, tzinfo=UTC)
MONDAY, SUNDAY = date(2026, 11, 16), date(2026, 11, 22)


def _block(**summary_overrides) -> dict:
    summary = summary_json(**summary_overrides)
    summary["content"] = {**summary["content"], "published_in_period": 12}
    return digest_engine.build(summary, 4, FETCHED)


def _content(**kwargs) -> DigestContent:
    return DigestContent(greeting="Hola", sections=DigestSections(done=[DigestItem(title="Hecho", description="")]),
                         **kwargs)


def test_el_bloque_solo_lleva_cifras_agregadas():
    block = _block()
    assert block == {
        "status": "ok", "fetched_at": FETCHED.isoformat(), "period_days": 30,
        "published_in_period": 12, "new_urls": 233, "curation_pending": 453, "open_alerts": 4,
        "ai_visibility": {"queries": 25, "aio_present": 25, "aio_cited": 5, "aio_mentioned": 6},
    }
    # Nada de Search Console (clics, impresiones, posición) ni de alertas con URL.
    flat = repr(block)
    assert "clicks" not in flat and "impressions" not in flat and "http" not in flat


def test_sin_dato_en_engine_no_se_pinta_ni_se_convierte_en_cero():
    block = _block(curation=None, ai_visibility=None)
    lines = digest_engine.lines(block)
    assert not any("Curación" in line for line in lines)
    assert not any("IA" in line for line in lines)
    assert lines[0] == "Últimos 30 días: 12 contenidos publicados y 233 URLs nuevas en la web."


def test_sin_ninguna_cifra_no_hay_bloque():
    empty = digest_engine.build({"period": {"days": 30}}, 0, FETCHED)
    assert digest_engine.is_available(empty) is False
    assert digest_engine.is_available(None) is False


def test_lineas_del_bloque():
    assert digest_engine.render_text(_block()) == [
        "SEO (Engine)",
        "  - Últimos 30 días: 12 contenidos publicados y 233 URLs nuevas en la web.",
        "  - Curación pendiente: 453 propuestas de mejora.",
        "  - Alertas abiertas: 4.",
        "  - Visibilidad en IA: 25 búsquedas vigiladas (con resumen de IA en 25, nos cita en 5, nos menciona en 6).",
        "Fuente: Engine, datos del 28/11/2026.",
    ]


def test_se_pinta_en_todos_los_formatos_y_se_puede_quitar():
    block = _block()
    for render in (render_slack, render_discord, render_email_plain, render_email):
        assert "SEO (Engine)" in render(_content(), tone=DigestTone.cercano, engine=block)
        assert "SEO (Engine)" not in render(_content(include_engine=False), tone=DigestTone.cercano, engine=block)
        assert "SEO (Engine)" not in render(_content(), tone=DigestTone.cercano, engine=None)
    custom = render_slack(_content(), slack_template={"sections": [{"key": "done"}]}, engine=block)
    assert "SEO (Engine)" in custom
    pdf = render_pdf(_content(), client_name="Fit", engine=block)
    assert pdf.startswith(b"%PDF")


def test_la_ia_no_recibe_el_bloque():
    """Lo pinta el código: el prompt del generador no lleva ninguna cifra de Engine."""
    raw = {"context_version": 2, "client_name": "Fit", "projects": [], "unresolved_projects": [],
           "totals": {}, "pending_followups": [], "engine": {**_block(), "curation_pending": 987654}}
    prompt = _build_user_prompt(raw, DigestTone.cercano)
    assert "987654" not in prompt and "Engine" not in prompt


def _db_with(row):
    result = MagicMock()
    result.first.return_value = row
    db = MagicMock()
    db.execute = AsyncMock(return_value=result)
    return db


async def test_collect_solo_en_semanas_y_con_foto_reciente():
    row = SimpleNamespace(summary=summary_json(), open_alerts=2, fetched_at=FETCHED)
    weekly = await digest_engine.collect(_db_with(row), 1, MONDAY, SUNDAY, now=FETCHED + timedelta(days=1))
    assert weekly["open_alerts"] == 2 and weekly["new_urls"] == 233
    # Mes natural (o periodo libre): sin bloque y sin consultar.
    db = _db_with(row)
    assert await digest_engine.collect(db, 1, date(2026, 10, 1), date(2026, 10, 31)) is None
    db.execute.assert_not_awaited()
    # Foto vieja: no se enseñan cifras caducadas al cliente.
    stale = await digest_engine.collect(_db_with(row), 1, MONDAY, SUNDAY,
                                        now=FETCHED + timedelta(days=digest_engine.MAX_AGE_DAYS + 1))
    assert stale is None
    assert await digest_engine.collect(_db_with(None), 1, MONDAY, SUNDAY) is None


def test_el_colector_lee_la_foto_y_nunca_las_alertas():
    """Las alertas (URLs, detalle por página) no entran en ningún camino de la IA."""
    collector = (ROOT / "backend" / "services" / "digest_collector.py").read_text(encoding="utf-8")
    block = (ROOT / "backend" / "services" / "digest_engine.py").read_text(encoding="utf-8")
    assert "digest_engine.collect" in collector
    alerts = re.compile(r"ClientEngineAlert|client_engine_alerts")
    assert not alerts.search(collector)
    assert not alerts.search(block.split('"""', 2)[2])  # fuera del docstring
