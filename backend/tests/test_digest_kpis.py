"""Indicadores clave del resumen mensual: qué entra y cómo se pinta (sin BD)."""
from backend.schemas.digest import DigestContent
from backend.services import digest_kpis
from backend.services.digest_pdf import render_pdf
from backend.services.digest_renderer import render_email, render_email_plain, render_slack


def _summary(**overrides):
    metric = {"key": "clicks", "label": "Clics desde Google", "source": "search", "unit": "number",
              "lower_is_better": False, "value": 1200, "previous": 1000, "year_ago": 800, "change": 20.0,
              "year_change": 50.0, "change_kind": "pct"}
    position = {"key": "position", "label": "Posición media", "source": "search", "unit": "position",
                "lower_is_better": True, "value": 7.2, "previous": 8.4, "year_ago": None, "change": -1.2,
                "year_change": None, "change_kind": "points"}
    ctr = {"key": "ctr", "label": "CTR en Google", "source": "search", "unit": "percent",
           "lower_is_better": False, "value": 3.1, "previous": 3.3, "year_ago": None, "change": -0.2,
           "year_change": None, "change_kind": "points"}
    empty = {**metric, "key": "leads", "label": "Leads", "value": None}
    base = {
        "period": {"current": {"start": "2026-11-01", "end": "2026-11-30", "days": 30},
                   "previous": {"start": "2026-10-01", "end": "2026-10-31", "days": 31},
                   "year_ago": {"start": "2025-11-01", "end": "2025-11-30", "days": 30}},
        "key_metrics": [metric, position, ctr, empty],
        "search": {"status": "ok", "complete": True},
        "analytics": {"status": "no_property"},
    }
    base.update(overrides)
    return base


def test_build_quita_las_metricas_sin_valor_y_sin_ninguna_no_hay_bloque():
    kpis = digest_kpis.build("content", _summary())
    assert [m["key"] for m in kpis["metrics"]] == ["clicks", "position", "ctr"]
    assert kpis["complete"] is True and kpis["month"] == {"start": "2026-11-01", "end": "2026-11-30"}
    assert digest_kpis.build("content", _summary(key_metrics=[])) is None


def test_provisional_si_alguna_fuente_no_tiene_el_mes_cerrado():
    kpis = digest_kpis.build("local", _summary(search={"status": "ok", "complete": False}))
    assert kpis["complete"] is False
    assert "provisionales" in digest_kpis.headline(kpis)
    # También si es la ficha de Google la que aún no tiene el mes entero.
    kpis = digest_kpis.build("local", _summary(business_profile={"status": "ok", "complete": False}))
    assert kpis["complete"] is False
    assert digest_kpis.build("local", _summary(business_profile={"status": "not_linked"}))["complete"] is True


def test_filas_con_su_unidad_y_el_signo_de_mejora():
    rows = {r["label"]: r for r in digest_kpis.rows(digest_kpis.build("content", _summary()))}
    assert (rows["Clics desde Google"]["current"], rows["Clics desde Google"]["change"]) == ("1.200", "+20,0 %")
    assert rows["Clics desde Google"]["sign"] == 1
    # La posición baja de 8,4 a 7,2: mejora, en verde.
    assert rows["Posición media"]["sign"] == 1 and rows["Posición media"]["change"] == "▲ 1,2"
    assert (rows["CTR en Google"]["current"], rows["CTR en Google"]["change"]) == ("3,10 %", "-0,20 p. p.")


def test_titular_y_comparacion_interanual():
    kpis = digest_kpis.build("local", _summary())
    assert digest_kpis.title(kpis) == "Indicadores clave · noviembre de 2026"
    assert "un negocio local" in digest_kpis.headline(kpis)
    assert digest_kpis.year_ago_line(kpis) == "Respecto a noviembre de 2025: clics desde google +50,0 %."


def _content(**flags):
    return DigestContent(greeting="Hola", date="", closing="Fin", **flags)


def test_sale_en_cada_formato_y_el_editor_puede_quitarlo():
    kpis = digest_kpis.build("content", _summary())
    assert "Indicadores clave" in render_email(_content(), kpis=kpis)
    assert "Indicadores clave" in render_email_plain(_content(), kpis=kpis)
    assert "Indicadores clave" in render_slack(_content(), kpis=kpis)
    assert render_pdf(_content(), kpis=kpis).startswith(b"%PDF")
    assert "Indicadores clave" not in render_email(_content(include_kpis=False), kpis=kpis)
    assert "Indicadores clave" not in render_email(_content(), kpis=None)
