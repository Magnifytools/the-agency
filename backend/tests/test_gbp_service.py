"""Google Business: lectura de respuestas, meses de búsquedas y state del OAuth (sin BD ni red)."""
from __future__ import annotations

import base64
import time
from datetime import date

import pytest

from backend.api.routes import gbp as gbp_routes
from backend.config import settings
from backend.services import gbp_service as gs


def test_cifras_diarias_un_dia_sin_valor_es_cero():
    data = {"multiDailyMetricTimeSeries": [{"dailyMetricTimeSeries": [
        {"dailyMetric": "CALL_CLICKS", "timeSeries": {"datedValues": [
            {"date": {"year": 2026, "month": 11, "day": 1}, "value": "3"},
            {"date": {"year": 2026, "month": 11, "day": 2}},
        ]}},
        {"dailyMetric": "BUSINESS_IMPRESSIONS_MOBILE_MAPS", "timeSeries": {"datedValues": [
            {"date": {"year": 2026, "month": 11, "day": 1}, "value": "40"},
        ]}},
        {"dailyMetric": "METRICA_NUEVA", "timeSeries": {"datedValues": [
            {"date": {"year": 2026, "month": 11, "day": 1}, "value": "9"},
        ]}},
    ]}]}
    rows = gs.parse_daily(data)
    assert rows[date(2026, 11, 1)]["call_clicks"] == 3
    assert rows[date(2026, 11, 1)]["impressions_maps_mobile"] == 40
    assert rows[date(2026, 11, 2)] == dict.fromkeys(gs.COLUMNS, 0)
    assert gs.parse_daily({}) == {}


def test_busquedas_con_cifra_o_con_umbral():
    rows = gs.parse_keywords({"searchKeywordsCounts": [
        {"searchKeyword": " cigarral toledo ", "insightsValue": {"value": "120"}},
        {"searchKeyword": "boda", "insightsValue": {"threshold": "15"}},
        {"searchKeyword": "", "insightsValue": {"value": "4"}},
        {"searchKeyword": "sin valor", "insightsValue": {}},
        {"searchKeyword": "x" * 400, "insightsValue": {"value": "1"}},
    ]})
    assert rows[:2] == [("cigarral toledo", 120, None), ("boda", None, 15)]
    assert len(rows) == 3 and len(rows[2][0]) == gs.KEYWORD_MAX_LENGTH


@pytest.mark.parametrize("today,expected", [
    (date(2026, 12, 10), date(2026, 11, 1)),
    (date(2026, 12, 4), date(2026, 10, 1)),   # antes del día 5 noviembre aún no está
    (date(2027, 1, 5), date(2026, 12, 1)),
])
def test_ultimo_mes_de_busquedas(today, expected):
    assert gs.last_keyword_month(today) == expected


def test_suelo_de_busquedas_son_16_meses_contando_el_actual():
    assert gs.keyword_floor(date(2026, 12, 10)) == date(2025, 9, 1)


def test_auth_url_pide_solo_fichas_y_vuelve_al_redirect_de_search_console(monkeypatch):
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "cid")
    url = gs.get_auth_url("st")
    assert "business.manage" in url and "webmasters" not in url
    assert "access_type=offline" in url and "api%2Fgsc%2Fcallback" in url


def test_state_firmado_con_su_proposito():
    state = gbp_routes.sign_state(7)
    assert gbp_routes.is_gbp_state(state)
    assert gbp_routes.verify_state(state) == 7
    # Uno de Search Console (o manipulado) no vale aquí.
    forged = base64.urlsafe_b64encode(f"gsc:7:{int(time.time())}:abc".encode()).decode()
    assert not gbp_routes.is_gbp_state(forged)
    with pytest.raises(ValueError):
        gbp_routes.verify_state(base64.urlsafe_b64encode(f"gbp:7:{int(time.time())}:abc".encode()).decode())
    assert not gbp_routes.is_gbp_state("no-es-base64!")


def test_job_gbp_lock_25_diario():
    from backend.services.job_catalog import job_definitions
    spec = next(d.spec for d in job_definitions() if d.spec.key == "gbp")
    assert (spec.lock_id, spec.interval_seconds) == (25, 86400)
    locks = [d.spec.lock_id for d in job_definitions()]
    assert len(locks) == len(set(locks))
