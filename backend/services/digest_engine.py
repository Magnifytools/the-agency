"""Bloque «SEO (Engine)» de los resúmenes semanales (integración Engine v1).

Lo arma el colector (``digest_collector``) en ``raw_context["engine"]`` desde la
última foto guardada de Engine (``client_engine_snapshots``) y lo pinta el
código en todos los formatos, como los bloques de Search Console y GA4: la IA
no lo redacta y su prompt no lo recibe.

Sólo cifras agregadas: contenidos publicados y URLs nuevas, curación pendiente,
alertas abiertas (el número, nunca sus títulos ni URLs) y visibilidad en IA.
Nada de consultas ni páginas de Search Console (regla de ``tests/test_gsc_detail.py``).

Cuándo existe: resumen de semana lunes-domingo, cliente enlazado y una foto
de hace como mucho ``MAX_AGE_DAYS`` con algún dato. Un dato que Engine no tiene
(``None``) no se pinta: nunca se inventa un cero.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.db.models import Client, ClientEngineSnapshot
from backend.services.digest_periods import period_cadence
from backend.services.temporal import business_zone

TITLE = "SEO (Engine)"
MAX_AGE_DAYS = 8
# Sin ninguna de estas cifras no hay bloque (sólo "alertas: ninguna" no aporta).
_FIELDS = ("published_in_period", "new_urls", "curation_pending", "ai_visibility")


def _get(block: dict | None, key: str):
    return block.get(key) if isinstance(block, dict) else None


def build(snapshot_summary: dict, open_alerts: int, fetched_at: datetime) -> dict:
    """Las cifras del bloque a partir del resumen guardado (puro, sin BD)."""
    summary = snapshot_summary or {}
    ai = summary.get("ai_visibility")
    ai_block = None
    if isinstance(ai, dict) and ai.get("queries") is not None:
        ai_block = {key: ai.get(key) for key in ("queries", "aio_present", "aio_cited", "aio_mentioned")}
    period = summary.get("period") or {}
    return {
        "status": "ok",
        "fetched_at": fetched_at.isoformat(),
        "period_days": period.get("days"),
        "published_in_period": _get(summary.get("content"), "published_in_period"),
        "new_urls": _get(summary.get("inventory"), "new_in_period"),
        "curation_pending": _get(summary.get("curation"), "pending_total"),
        "open_alerts": open_alerts,
        "ai_visibility": ai_block,
    }


async def collect(db: AsyncSession, client_id: int, period_start: date, period_end: date,
                  *, now: datetime | None = None) -> dict | None:
    """El bloque para ``raw_context["engine"]``, o None si no toca o no hay datos recientes."""
    if period_cadence(period_start, period_end) != "weekly":
        return None
    row = (await db.execute(
        select(ClientEngineSnapshot.summary, ClientEngineSnapshot.open_alerts, ClientEngineSnapshot.fetched_at)
        .join(Client, Client.id == ClientEngineSnapshot.client_id)
        .where(ClientEngineSnapshot.client_id == client_id,
               ClientEngineSnapshot.engine_client_id == Client.engine_client_id)
    )).first()
    if row is None:
        return None
    now = now or datetime.now(row.fetched_at.tzinfo)
    if now - row.fetched_at > timedelta(days=MAX_AGE_DAYS):
        return None
    block = build(row.summary, row.open_alerts, row.fetched_at)
    return block if is_available(block) else None


def is_available(engine: dict | None) -> bool:
    return bool(engine) and engine.get("status") == "ok" and any(engine.get(key) is not None for key in _FIELDS)


def _int(value: int) -> str:
    return f"{value:,}".replace(",", ".")


def _day(iso: str) -> str:
    return datetime.fromisoformat(iso).astimezone(business_zone()).strftime("%d/%m/%Y")


def lines(engine: dict) -> list[str]:
    """Las líneas del bloque, sin título ni fuente (las comparten texto, HTML y PDF)."""
    out = []
    days = engine.get("period_days") or 30
    published, new_urls = engine.get("published_in_period"), engine.get("new_urls")
    parts = []
    if published is not None:
        parts.append(f"{_int(published)} contenidos publicados")
    if new_urls is not None:
        parts.append(f"{_int(new_urls)} URLs nuevas en la web")
    if parts:
        out.append(f"Últimos {days} días: {' y '.join(parts)}.")
    if engine.get("curation_pending") is not None:
        out.append(f"Curación pendiente: {_int(engine['curation_pending'])} propuestas de mejora.")
    if engine.get("open_alerts") is not None:
        count = engine["open_alerts"]
        out.append("Alertas abiertas: ninguna." if count == 0 else f"Alertas abiertas: {_int(count)}.")
    ai = engine.get("ai_visibility")
    if ai and ai.get("queries") is not None:
        text = f"Visibilidad en IA: {_int(ai['queries'])} búsquedas vigiladas"
        extra = []
        if ai.get("aio_present") is not None:
            extra.append(f"con resumen de IA en {_int(ai['aio_present'])}")
        if ai.get("aio_cited") is not None:
            extra.append(f"nos cita en {_int(ai['aio_cited'])}")
        if ai.get("aio_mentioned") is not None:
            extra.append(f"nos menciona en {_int(ai['aio_mentioned'])}")
        out.append(text + (f" ({', '.join(extra)})." if extra else "."))
    return out


def source(engine: dict) -> str:
    return f"Fuente: Engine, datos del {_day(engine['fetched_at'])}."


def render_text(engine: dict, *, bold: str = "") -> list[str]:
    return [f"{bold}{TITLE}{bold}", *(f"  - {line}" for line in lines(engine)), source(engine)]


def render_html(engine: dict, *, esc, dark: str, gray: str, border: str) -> str:
    items = "".join(
        f'<tr><td style="padding:8px 0;font-size:14px;color:{dark};border-top:1px solid {border};">{esc(line)}</td></tr>'
        for line in lines(engine)
    )
    return f"""\
    <tr>
      <td style="padding:28px 0 0 0;">
        <p style="margin:0 0 12px 0;font-size:16px;font-weight:700;color:{dark};">{esc(TITLE)}</p>
        <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
          {items}
        </table>
        <p style="margin:8px 0 0 0;font-size:12px;color:#999999;">{esc(source(engine))}</p>
      </td>
    </tr>"""
