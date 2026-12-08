"""Cliente HTTP de Engine v1 (`services/engine_integration.py`): sin BD ni red.

Engine se simula con `tests/engine_fake.FakeEngine` (formas JSON exactas del contrato).
"""
from __future__ import annotations

from uuid import UUID

import httpx
import pytest

from backend.config import settings
from backend.services import engine_integration
from backend.services.engine_integration import EngineError, open_api
from backend.tests.engine_fake import FIT, KEY, FakeEngine, alert_json, summary_json

FIT_ID = UUID(FIT)


@pytest.fixture
def fake(monkeypatch):
    return FakeEngine().install(monkeypatch)


async def test_sin_url_o_sin_clave_no_esta_configurado_y_no_llama(monkeypatch):
    assert engine_integration.is_configured() is False
    with pytest.raises(EngineError) as exc:
        async with open_api():
            pass
    assert (exc.value.code, exc.value.status) == ("engine_not_configured", 503)
    monkeypatch.setattr(settings, "ENGINE_INTEGRATION_URL", "https://engine.test")
    monkeypatch.setattr(settings, "ENGINE_INTEGRATION_KEY", "   ")
    assert engine_integration.is_configured() is False


async def test_lista_clientes_con_la_cabecera_y_el_prefijo(fake):
    async with open_api() as api:
        clients = await api.list_clients()
    request = fake.requests[0]
    assert request.url == httpx.URL("https://engine.test/api/integration/v1/clients")
    assert request.headers["X-Engine-Integration-Key"] == KEY
    assert clients[0].engine_client_id == FIT_ID
    assert clients[0].domains == ("fitgeneration.es",)
    assert clients[0].engine_url == f"https://engine.magnifytools.com/?client={FIT}"
    assert clients[1].agency_client_id == 99


async def test_url_base_con_barra_final_no_duplica(monkeypatch):
    fake = FakeEngine().install(monkeypatch, url="https://engine.test/")
    async with open_api() as api:
        await api.list_clients()
    assert fake.requests[0].url.path == "/api/integration/v1/clients"


@pytest.mark.parametrize("body", [
    {"clients": []},                                         # sin schema
    {"schema": "engine-integration-v2", "clients": []},      # otra versión
])
async def test_rechaza_respuestas_sin_el_esquema_v1(fake, body):
    fake.fail["GET /api/integration/v1/clients"] = httpx.Response(200, json=body)
    async with open_api() as api:
        with pytest.raises(EngineError) as exc:
            await api.list_clients()
    assert exc.value.code == "invalid_response"


@pytest.mark.parametrize(("response", "code", "status"), [
    (httpx.Response(401, json={"detail": "invalid_integration_key"}), "engine_unauthorized", 502),
    (httpx.Response(503, json={"detail": "engine_integration_not_configured"}), "engine_integration_disabled", 503),
    (httpx.Response(503, json={"detail": "engine_integration_migration_pending"}),
     "engine_integration_migration_pending", 503),
    (httpx.Response(503, json={"detail": "engine_db_unavailable"}), "engine_unavailable", 503),
    (httpx.Response(422, json={"detail": "invalid_days"}), "engine_unavailable", 502),
    (httpx.Response(500, json={"detail": "boom"}), "engine_unavailable", 502),
    (httpx.ReadTimeout("lento"), "engine_timeout", 504),
    (httpx.ConnectError("caído"), "engine_unavailable", 502),
])
async def test_errores_de_engine_con_codigo_y_mensaje(fake, response, code, status):
    fake.fail["GET /api/integration/v1/clients"] = response
    async with open_api() as api:
        with pytest.raises(EngineError) as exc:
            await api.list_clients()
    assert (exc.value.code, exc.value.status) == (code, status)
    assert KEY not in exc.value.message


async def test_timeout_de_15_segundos():
    assert engine_integration.TIMEOUT_SECONDS == 15.0


async def test_enlazar_desenlazar_y_crear(fake):
    async with open_api() as api:
        linked = await api.link(FIT_ID, 7)
        assert linked.agency_client_id == 7
        await api.unlink(FIT_ID)
        created = await api.create("Taxfix", 16, "taxfix.com")
    assert fake.calls() == [
        f"PUT /api/integration/v1/clients/{FIT}/link",
        f"DELETE /api/integration/v1/clients/{FIT}/link",
        "POST /api/integration/v1/clients",
    ]
    assert fake.requests[0].content == b'{"agency_client_id":7}'
    assert fake.requests[2].content == b'{"name":"Taxfix","agency_client_id":16,"domain":"taxfix.com"}'
    assert created.name == "Taxfix" and created.agency_client_id == 16


async def test_crear_sin_dominio_no_lo_manda(fake):
    async with open_api() as api:
        await api.create("Taxfix", 16, None)
    assert fake.requests[0].content == b'{"name":"Taxfix","agency_client_id":16}'


async def test_409_ya_enlazado(fake):
    async with open_api() as api:
        with pytest.raises(EngineError) as exc:
            await api.create("Otro", 99, None)
    assert (exc.value.code, exc.value.status) == ("agency_client_already_linked", 409)


async def test_desenlazar_un_cliente_que_ya_no_existe_no_falla(fake):
    async with open_api() as api:
        await api.unlink(UUID("00000000-0000-4000-8000-000000000000"))


async def test_resumen_saneado_conserva_null_y_no_inventa_ceros(fake):
    fake.summary[FIT] = summary_json(content=None, search={"clicks": None, "impressions": 10, "avg_position": None,
                                                          "window_days": 90, "source": "gsc", "nuevo": 1},
                                     extra_block={"x": 1})
    del fake.summary[FIT]["decay"]  # bloque omitido: la función no existe en Engine
    async with open_api() as api:
        summary = await api.summary(FIT_ID)
    assert fake.requests[0].url.params["days"] == "30"
    assert summary["content"] is None
    assert "decay" not in summary
    assert summary["search"] == {"clicks": None, "impressions": 10, "avg_position": None, "window_days": 90,
                                 "source": "gsc", "start": None, "end": None, "urls_measured": None}
    assert summary["unavailable"] == []
    assert "extra_block" not in summary
    assert summary["inventory"]["urls_total"] == 2766
    assert summary["curation"]["by_category"] == {"decay": 125, "cannibalizacion": 190, "thin": 38}
    assert summary["generated_at"] == "2026-11-28T10:00:00+00:00"
    assert summary["links"]["dashboard"].startswith("https://engine.magnifytools.com/")


@pytest.mark.parametrize("override", [
    {"engine_client_id": "5c1f0e44-0000-4000-8000-000000000002"},     # de otro cliente
    {"generated_at": "2026-11-28T10:00:00"},                          # sin zona
    {"inventory": {"urls_total": "2766"}},                            # tipo incorrecto
    {"inventory": {"urls_total": -1}},
    {"search": {"avg_position": True}},
    {"period": {"days": 30, "start": "ayer", "end": "2026-11-28"}},
    {"curation": []},
])
async def test_resumen_con_forma_incorrecta_se_rechaza_entero(fake, override):
    fake.summary[FIT] = summary_json(**override)
    async with open_api() as api:
        with pytest.raises(EngineError) as exc:
            await api.summary(FIT_ID)
    assert exc.value.code == "invalid_response"


async def test_bloques_no_disponibles_y_campos_nuevos_de_search(fake):
    fake.summary[FIT] = summary_json(curation=None, unavailable=["curation"])
    async with open_api() as api:
        summary = await api.summary(FIT_ID)
    assert summary["curation"] is None and summary["unavailable"] == ["curation"]
    assert (summary["search"]["start"], summary["search"]["end"], summary["search"]["urls_measured"]) == (
        "2026-08-30", "2026-11-27", 2410)


async def test_enlaces_que_no_son_http_se_descartan(fake):
    fake.summary[FIT] = summary_json(links={"dashboard": "javascript:alert(1)", "curation": "https://e.test/c"})
    async with open_api() as api:
        summary = await api.summary(FIT_ID)
    assert summary["links"] == {"curation": "https://e.test/c"}


async def test_alertas_validadas_deduplicadas_y_sin_since(fake):
    fake.alerts[FIT] = [
        alert_json("decay:1"),
        alert_json("decay:1", title="Repetida"),
        alert_json("crawl:9", type="crawl_errors", severity="medium", resolved_at="2026-11-28T09:00:00Z",
                   urls=["https://fitgeneration.es/a", "ftp://x"]),
        alert_json("nuevo:1", type="tipo_futuro", severity="low"),
    ]
    async with open_api() as api:
        batch = await api.alerts(FIT_ID)
    assert "since" not in fake.requests[0].url.params
    # Con medium: un flag rebajado de alta a media no desaparece sin resolved_at.
    assert fake.requests[0].url.params["min_severity"] == "medium"
    assert dict(batch.sources) == {"decay_drop": "ok", "crawl_errors": "ok", "sitemap_missing": "ok"}
    assert [a.id for a in batch.alerts] == ["decay:1", "crawl:9", "nuevo:1"]
    assert batch.alerts[0].title == "Caída de tráfico: /blog/proteina"
    assert batch.alerts[1].resolved_at is not None and batch.alerts[1].urls == ("https://fitgeneration.es/a",)
    assert batch.truncated is False


async def test_alertas_cortadas_y_fuentes_no_disponibles(fake):
    fake.alerts[FIT] = [alert_json(f"decay:{n}") for n in range(201)]
    fake.sources[FIT] = {"decay_drop": "ok", "crawl_errors": "unavailable", "sitemap_missing": "migration_pending"}
    async with open_api() as api:
        batch = await api.alerts(FIT_ID)
    assert batch.truncated is True and len(batch.alerts) == 200
    assert dict(batch.sources)["crawl_errors"] == "unavailable"


async def test_sin_campo_truncated_se_deduce_del_limite(fake):
    fake.fail[f"GET /api/integration/v1/clients/{FIT}/alerts"] = httpx.Response(200, json={
        "schema": "engine-integration-v1", "alerts": [alert_json(f"decay:{n}") for n in range(200)]})
    async with open_api() as api:
        batch = await api.alerts(FIT_ID)
    assert batch.truncated is True and batch.sources == ()


@pytest.mark.parametrize("bad", [
    {"id": ""}, {"id": "x" * 201}, {"title": " "}, {"detected_at": None}, {"detected_at": "2026-11-27"},
    {"resolved_at": "nunca"}, {"severity": None},
])
async def test_alerta_con_forma_incorrecta_invalida_la_respuesta(fake, bad):
    fake.alerts[FIT] = [alert_json(**bad)]
    async with open_api() as api:
        with pytest.raises(EngineError) as exc:
            await api.alerts(FIT_ID)
    assert exc.value.code == "invalid_response"
