"""Pestaña Métricas: periodos, comparaciones, métricas clave por tipo y PageSpeed (sin BD)."""
from __future__ import annotations

from datetime import date

import httpx
import pytest

from backend.services import client_metrics as cm
from backend.services import pagespeed

TODAY = date(2026, 12, 5)
ANCHOR = date(2026, 12, 3)


def test_rango_movil_acaba_en_el_ultimo_dia_con_datos():
    p = cm.resolve_period("28d", None, None, anchor=ANCHOR, today=TODAY)
    assert (p.current.start, p.current.end, p.current.days) == (date(2026, 11, 6), ANCHOR, 28)
    assert (p.previous.start, p.previous.end) == (date(2026, 10, 9), date(2026, 11, 5))
    # Año anterior: 364 días antes (mismos días de la semana).
    assert (p.year_ago.start, p.year_ago.end) == (date(2025, 11, 7), date(2025, 12, 4))
    assert p.year_ago.start.weekday() == p.current.start.weekday()
    assert not p.natural_month


def test_mes_pasado_compara_con_el_mes_anterior_y_el_mismo_mes_del_ano_anterior():
    p = cm.resolve_period("last_month", None, None, anchor=ANCHOR, today=TODAY)
    assert (p.current.start, p.current.end) == (date(2026, 11, 1), date(2026, 11, 30))
    assert (p.previous.start, p.previous.end) == (date(2026, 10, 1), date(2026, 10, 31))
    assert (p.year_ago.start, p.year_ago.end) == (date(2025, 11, 1), date(2025, 11, 30))
    assert p.natural_month


def test_enero_compara_con_diciembre_del_ano_anterior():
    p = cm.resolve_period("last_month", None, None, anchor=ANCHOR, today=date(2027, 2, 10))
    assert (p.current.start, p.current.end) == (date(2027, 1, 1), date(2027, 1, 31))
    assert (p.previous.start, p.previous.end) == (date(2026, 12, 1), date(2026, 12, 31))


def test_rango_propio_que_es_un_mes_natural_se_trata_como_mes():
    p = cm.resolve_period("custom", date(2026, 2, 1), date(2026, 2, 28), anchor=ANCHOR, today=TODAY)
    assert p.natural_month
    assert (p.previous.start, p.previous.end) == (date(2026, 1, 1), date(2026, 1, 31))


@pytest.mark.parametrize("start,end,code", [
    (None, date(2026, 11, 1), "invalid_dates"),
    (date(2026, 11, 10), date(2026, 11, 1), "invalid_dates"),
    (date(2026, 11, 10), TODAY, "invalid_dates"),
    (date(2025, 1, 1), date(2026, 11, 1), "invalid_dates"),
])
def test_rango_propio_invalido(start, end, code):
    with pytest.raises(cm.MetricsError) as exc:
        cm.resolve_period("custom", start, end, anchor=ANCHOR, today=TODAY)
    assert exc.value.code == code and exc.value.status == 422


def _blocks(profile_brand=True):
    search = {"status": "ok",
              "current": {"clicks": 120, "impressions": 3000, "ctr": 4.0, "position": 8.5},
              "previous": {"clicks": 100, "impressions": 2500, "ctr": 4.0, "position": 9.0},
              "year_ago": None,
              "detail": {"brand": {"brand_clicks": 30, "generic_clicks": 70} if profile_brand else None}}
    analytics = {"status": "ok",
                 "current": {"sessions": 400, "key_events": 20.0, "ai_sessions": 4, "conversion_rate": 5.0},
                 "previous": {"sessions": 500, "key_events": 10.0, "ai_sessions": 0, "conversion_rate": 2.0},
                 "year_ago": None,
                 "leads": {"current": 12, "previous": 8, "year_ago": None}}
    return {"search": search, "analytics": analytics}


def test_metricas_clave_segun_el_tipo():
    local = cm.key_metrics("local", _blocks())
    assert [m["key"] for m in local] == cm.KEY_METRICS["local"]
    leads = {m["key"]: m for m in cm.key_metrics("leads", _blocks())}
    assert leads["leads"]["value"] == 12 and leads["leads"]["change"] == 50.0
    # Tasa: diferencia en puntos, no porcentaje.
    assert leads["conversion_rate"]["change"] == 3.0 and leads["conversion_rate"]["change_kind"] == "points"
    content = {m["key"]: m for m in cm.key_metrics("content", _blocks())}
    assert content["position"]["lower_is_better"] is True and content["position"]["change"] == -0.5
    # Sin tipo: las cuatro básicas.
    assert [m["key"] for m in cm.key_metrics(None, _blocks())] == cm.KEY_METRICS[None]


def test_marca_sin_terminos_y_sin_fuente_son_nulos_no_ceros():
    blocks = _blocks(profile_brand=False)
    blocks["analytics"] = {"status": "no_property"}
    by_key = {m["key"]: m for m in cm.key_metrics("local", blocks)}
    assert by_key["brand_clicks"]["value"] is None
    assert by_key["sessions"]["value"] is None and by_key["sessions"]["change"] is None
    # La marca sólo tiene periodo actual.
    assert {m["key"]: m for m in cm.key_metrics("local", _blocks())}["brand_clicks"]["previous"] is None


def test_metricas_de_la_ficha_de_google_en_el_tipo_local():
    blocks = _blocks()
    blocks["business_profile"] = {
        "status": "ok",
        "current": {"calls": 12, "directions": 30, "website_clicks": 20, "impressions": 900},
        "previous": {"calls": 6, "directions": 30, "website_clicks": 25, "impressions": 1000},
        "year_ago": None,
    }
    by_key = {m["key"]: m for m in cm.key_metrics("local", blocks)}
    assert cm.KEY_METRICS["local"][:4] == ["gbp_calls", "gbp_directions", "gbp_website_clicks", "gbp_impressions"]
    assert (by_key["gbp_calls"]["value"], by_key["gbp_calls"]["change"]) == (12, 100.0)
    assert by_key["gbp_website_clicks"]["change"] == -20.0
    assert by_key["gbp_impressions"]["year_change"] is None
    # Sin ficha enlazada (o sin importar todavía): vacías, nunca cero.
    for business in (None, {"status": "not_linked"}, {"status": "not_synced"}):
        blocks["business_profile"] = business
        by_key = {m["key"]: m for m in cm.key_metrics("local", blocks)}
        assert by_key["gbp_calls"]["value"] is None and by_key["gbp_calls"]["change"] is None


def test_by_range_separa_los_dos_rangos_de_ga4():
    result = {"rows": [
        {"dimensionValues": [{"value": "Organic Search"}, {"value": "current"}],
         "metricValues": [{"value": "100"}]},
        {"dimensionValues": [{"value": "Organic Search"}, {"value": "previous"}],
         "metricValues": [{"value": "80"}]},
    ]}
    out = cm._by_range(result, ["sessions"], 1)
    assert out["current"][("Organic Search",)] == {"sessions": 100}
    assert out["previous"][("Organic Search",)] == {"sessions": 80}


# ── PageSpeed ────────────────────────────────────────────────────────

PSI = {
    "id": "https://acme.com/",
    "lighthouseResult": {
        "finalDisplayedUrl": "https://acme.com/",
        "fetchTime": "2026-12-05T10:00:00.000Z",
        "categories": {"performance": {"score": 0.87}},
        "audits": {
            "largest-contentful-paint": {"numericValue": 2512.4},
            "cumulative-layout-shift": {"numericValue": 0.0412},
            "total-blocking-time": {"numericValue": 120.2},
        },
    },
    "loadingExperience": {"origin_fallback": True, "metrics": {}},
    "originLoadingExperience": {
        "overall_category": "AVERAGE",
        "metrics": {
            "LARGEST_CONTENTFUL_PAINT_MS": {"percentile": 2300, "category": "FAST"},
            "INTERACTION_TO_NEXT_PAINT": {"percentile": 250, "category": "AVERAGE"},
            "CUMULATIVE_LAYOUT_SHIFT_SCORE": {"percentile": 5, "category": "FAST"},
        },
    },
}


@pytest.fixture(autouse=True)
def _clean_pagespeed():
    pagespeed.clear_cache()
    yield
    pagespeed.clear_cache()


def test_parse_pagespeed_usa_el_dominio_si_la_pagina_no_tiene_datos():
    out = pagespeed.parse(PSI, "mobile")
    assert out["score"] == 87
    assert out["lab"] == {"lcp_ms": 2512, "cls": 0.041, "tbt_ms": 120}
    assert out["field"]["scope"] == "origin" and out["field"]["overall"] == "AVERAGE"
    assert out["field"]["metrics"]["cls"] == {"value": 0.05, "category": "FAST"}
    assert out["field"]["metrics"]["inp_ms"]["value"] == 250


async def test_pagespeed_clave_en_cabecera_y_cache(monkeypatch):
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=PSI)

    monkeypatch.setattr(pagespeed, "_transport", lambda: httpx.MockTransport(handler))
    monkeypatch.setattr(pagespeed.settings, "PAGESPEED_API_KEY", "secreta")
    first = await pagespeed.run("https://acme.com/")
    second = await pagespeed.run("https://acme.com/")
    assert len(seen) == 1 and first["cached"] is False and second["cached"] is True
    assert seen[0].headers["X-goog-api-key"] == "secreta"
    assert "secreta" not in str(seen[0].url)
    assert seen[0].url.params["strategy"] == "mobile"
    await pagespeed.run("https://acme.com/", refresh=True)
    assert len(seen) == 2


@pytest.mark.parametrize("status,body,code", [
    (429, "{}", "rate_limited"),
    (500, '{"error": {"message": "Lighthouse returned error: FAILED_DOCUMENT_REQUEST"}}', "unreachable"),
    (503, "{}", "google_error"),
])
async def test_pagespeed_errores(monkeypatch, status, body, code):
    monkeypatch.setattr(pagespeed, "_transport",
                        lambda: httpx.MockTransport(lambda r: httpx.Response(status, text=body)))
    with pytest.raises(pagespeed.PageSpeedError) as exc:
        await pagespeed.run("https://acme.com/")
    assert exc.value.code == code


async def test_pagespeed_rechaza_lo_que_no_es_url():
    with pytest.raises(pagespeed.PageSpeedError) as exc:
        await pagespeed.run("acme.com")
    assert exc.value.code == "invalid_url"
