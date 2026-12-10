"""Bloque «Indicadores clave» del resumen mensual, según el tipo de informe.

Las métricas clave del tipo de informe del cliente (`Client.report_profile`,
las mismas de la pestaña Métricas: `client_metrics.KEY_METRICS`) del mes natural
del resumen, frente al mes anterior y al mismo mes del año anterior. Sin tipo
de informe no hay bloque (los de Search Console y GA4 ya dan lo básico).

Como la foto del mes de Search Console (`digest_seo_detail`), sale de lo
importado (incluye marca/genéricas del detalle y leads por landing), así que
NO va en `raw_context` (llega entero a la IA): se guarda en
`digest_kpi_snapshots`. Mientras el resumen no ha salido de la app se recalcula
al pintarlo; cuando ya salió se lee la guardada, que es lo que se envió.
"""
from __future__ import annotations

from datetime import date

from sqlalchemy import delete, func
from sqlalchemy.dialects.postgresql import insert as pg_insert

from backend.db.models import Client, DigestKpiSnapshot, WeeklyDigest
from backend.services import client_metrics
from backend.services.digest_periods import format_month
from backend.services.digest_seo import _GREEN, _NEUTRAL, _RED, _change, _dec, _int, _month_of
from backend.services.gsc_service import is_full_month, normalize_site_url

# Cómo se nombra cada tipo en el titular («… de un negocio local»).
PROFILE_PHRASE = {
    "local": "un negocio local",
    "leads": "una web de captación de clientes",
    "ecommerce": "una tienda online",
    "content": "una web de contenidos",
}


def _range(r: dict) -> dict:
    return {"start": r["start"], "end": r["end"]}


def build(profile: str, summary: dict) -> dict | None:
    """El bloque a partir del resumen de `client_metrics.summary` (puro: lo prueban los tests)."""
    metrics = [
        {key: m[key] for key in ("key", "label", "unit", "lower_is_better", "value", "previous",
                                 "year_ago", "change", "year_change")}
        for m in summary["key_metrics"] if m["value"] is not None
    ]
    if not metrics:
        return None
    period = summary["period"]
    sources = [summary[name] for name in ("search", "analytics", "business_profile")
               if (summary.get(name) or {}).get("status") == "ok"]
    return {
        "status": "ok",
        "profile": profile,
        "month": _range(period["current"]),
        "previous": _range(period["previous"]),
        "year_ago": _range(period["year_ago"]),
        # Algún dato aún no es final hasta el último día del mes.
        "complete": all(source.get("complete") for source in sources),
        "metrics": metrics,
    }


async def compute(db, client: Client, month_start: date, month_end: date, *,
                  today: date | None = None) -> dict | None:
    if client.report_profile not in PROFILE_PHRASE:
        return None
    summary = await client_metrics.summary(db, client, preset="custom", start=month_start, end=month_end,
                                           today=today)
    return build(client.report_profile, summary)


async def for_digest(db, digest: WeeklyDigest, *, may_compute: bool) -> dict | None:
    """El bloque que se pinta con este resumen (sólo de mes natural).

    `may_compute`: el resumen aún no ha salido de la app → se recalcula y se
    guarda (con commit) si cambió; si ya salió, sólo se lee lo guardado.
    """
    if not is_full_month(digest.period_start, digest.period_end):
        return None
    stored = await db.get(DigestKpiSnapshot, digest.id)
    if not may_compute:
        return stored.payload if stored else None
    client = await db.get(Client, digest.client_id)
    try:
        payload = await compute(db, client, digest.period_start, digest.period_end) if client else None
    except client_metrics.MetricsError:
        payload = None
    if payload is None:
        if stored is not None:
            await db.execute(delete(DigestKpiSnapshot).where(DigestKpiSnapshot.digest_id == digest.id))
            await db.commit()
        return None
    site_url = normalize_site_url(client.gsc_url)
    if stored is None or stored.payload != payload or stored.site_url != site_url:
        await db.execute(
            pg_insert(DigestKpiSnapshot)
            .values(digest_id=digest.id, site_url=site_url, payload=payload)
            .on_conflict_do_update(
                index_elements=[DigestKpiSnapshot.digest_id],
                set_={"site_url": site_url, "payload": payload, "computed_at": func.now()},
            )
        )
        await db.commit()
    return payload


# ── Pintar (email, Slack, Discord, texto, PDF) ───────────────────────


def is_available(kpis: dict | None) -> bool:
    return bool(kpis) and kpis.get("status") == "ok" and bool(kpis.get("metrics"))


def _value(metric: dict, which: str) -> str:
    value = metric.get(which)
    if value is None:
        return "—"
    if metric["unit"] == "percent":
        return f"{_dec(value, 2)} %"
    if metric["unit"] == "position":
        return _dec(value)
    return _int(int(value)) if float(value).is_integer() else _dec(value)


def _delta(metric: dict, which: str) -> tuple[str, int]:
    value = metric.get(which)
    if metric["unit"] == "position":
        # `_change` de posición espera positivo = mejora (la posición baja).
        return _change(None if value is None else -value, unit="position")
    if metric["unit"] == "percent":
        return _change(value, unit="pp")
    text, sign = _change(value, unit="%")
    return text, -sign if metric.get("lower_is_better") else sign


def title(kpis: dict) -> str:
    return f"Indicadores clave · {format_month(date.fromisoformat(kpis['month']['start']))}"


def headline(kpis: dict) -> str:
    phrase = PROFILE_PHRASE.get(kpis["profile"], "esta web")
    text = (f"Las cifras que más importan en {phrase}, frente a {_month_of(kpis['previous'])} "
            f"y a {format_month(date.fromisoformat(kpis['year_ago']['start']))}.")
    if not kpis.get("complete", True):
        text += " Cifras provisionales: Google aún no ha cerrado todos los días del mes."
    return text


def rows(kpis: dict) -> list[dict]:
    out = []
    for metric in kpis["metrics"]:
        change_text, sign = _delta(metric, "change")
        out.append({"label": metric["label"], "current": _value(metric, "value"),
                    "previous": _value(metric, "previous"), "change": change_text, "sign": sign})
    return out


def year_ago_line(kpis: dict) -> str | None:
    parts = [f"{metric['label'].lower()} {_delta(metric, 'year_change')[0]}"
             for metric in kpis["metrics"] if metric.get("year_change") is not None]
    if not parts:
        return None
    return f"Respecto a {format_month(date.fromisoformat(kpis['year_ago']['start']))}: {', '.join(parts)}."


SOURCE = "Fuente: Google Search Console y Google Analytics 4."


def render_text(kpis: dict, *, bold: str = "") -> list[str]:
    previous_month = _month_of(kpis["previous"])
    lines = [f"{bold}{title(kpis)}{bold}", headline(kpis)]
    for row in rows(kpis):
        lines.append(f"  - {row['label']}: {row['current']} (en {previous_month}: {row['previous']}; {row['change']})")
    extra = year_ago_line(kpis)
    if extra:
        lines.append(extra)
    lines.append(SOURCE)
    return lines


def render_html(kpis: dict, *, esc, dark: str, gray: str, border: str) -> str:
    month = _month_of(kpis["month"]).capitalize()
    previous = _month_of(kpis["previous"]).capitalize()
    head_cell = f'padding:6px 0;font-size:12px;color:{gray};text-align:right;'
    head = (f'<td style="{head_cell}">{esc(month)}</td><td style="{head_cell}">{esc(previous)}</td>'
            f'<td style="{head_cell}">Cambio</td>')
    body = ""
    for row in rows(kpis):
        color = _GREEN if row["sign"] > 0 else _RED if row["sign"] < 0 else _NEUTRAL
        cell = f'border-top:1px solid {border};padding:8px 0;font-size:14px;text-align:right;'
        body += (f'<tr><td style="padding:8px 0;font-size:14px;color:{dark};border-top:1px solid {border};">'
                 f'{esc(row["label"])}</td>'
                 f'<td style="{cell}color:{dark};font-weight:600;">{esc(row["current"])}</td>'
                 f'<td style="{cell}color:{gray};">{esc(row["previous"])}</td>'
                 f'<td style="{cell}color:{color};font-weight:600;">{esc(row["change"])}</td></tr>')
    extra = year_ago_line(kpis)
    extra_html = f'<p style="margin:10px 0 0 0;font-size:13px;color:{gray};">{esc(extra)}</p>' if extra else ""
    return f"""\
    <tr>
      <td style="padding:28px 0 0 0;">
        <p style="margin:0 0 6px 0;font-size:16px;font-weight:700;color:{dark};">{esc(title(kpis))}</p>
        <p style="margin:0 0 12px 0;font-size:14px;color:{gray};line-height:1.5;">{esc(headline(kpis))}</p>
        <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
          <tr><td style="padding:6px 0;font-size:12px;color:{gray};"></td>{head}</tr>
          {body}
        </table>
        {extra_html}
        <p style="margin:8px 0 0 0;font-size:12px;color:#999999;">{SOURCE}</p>
      </td>
    </tr>"""
