"""Borradores automáticos del informe mensual: mismo camino que «Preparar», un aviso y nunca dos."""
import pytest
from sqlalchemy import func, select

from backend.config import settings
from backend.db.models import (
    Client, ClientReportPolicy, ClientStatus, DigestKpiSnapshot, DigestStatus, DigestTone,
    Notification, WeeklyDigest,
)
from backend.services import digest_kpis, monthly_drafts
from backend.services.digest_periods import last_closed_monthly_period
from backend.services.temporal import business_today

pytestmark = pytest.mark.integration


def content():
    return {"greeting": "Hola", "date": "", "sections": {"done": [], "need": [], "next": [], "metrics": []},
            "closing": "Fin"}


async def collect(db, client_id, start, end):
    return {"client_name": "Auto", "source_catalog": {}}


async def generate(raw, tone):
    return content()


@pytest.fixture(autouse=True)
def from_day_one(monkeypatch):
    monkeypatch.setattr(settings, "MONTHLY_DRAFTS_DAY", 1)


async def _client(db, name, *, monthly=True, weekly=False, responsible=None, status=ClientStatus.active):
    client = Client(name=name, status=status)
    db.add(client)
    await db.flush()
    db.add(ClientReportPolicy(client_id=client.id, monthly_enabled=monthly, weekly_enabled=weekly,
                              responsible_user_id=responsible))
    return client


async def test_prepara_el_borrador_del_mes_avisa_y_no_repite(db_session, admin_user):
    on = await _client(db_session, "AAA mensual", responsible=admin_user.id)
    await _client(db_session, "AAA solo semanal", monthly=False, weekly=True, responsible=admin_user.id)
    await _client(db_session, "AAA antiguo", responsible=admin_user.id, status=ClientStatus.finished)
    on_id, admin_id = on.id, admin_user.id
    await db_session.commit()

    result = await monthly_drafts.run(db_session, today=business_today(), collector=collect, generator=generate)
    assert result.status == "ok" and len(result.generated) == 1 and not result.failed
    digest = await db_session.get(WeeklyDigest, result.generated[0])
    start, end = last_closed_monthly_period()
    assert (digest.client_id, digest.period_start, digest.period_end) == (on_id, start, end)
    assert digest.status == DigestStatus.draft and digest.created_by == admin_id
    assert digest.raw_context["_generation"]["key"] == monthly_drafts.generation_key(on_id, start)
    [notice] = (await db_session.execute(select(Notification).where(
        Notification.entity_type == "digest", Notification.entity_id == digest.id))).scalars().all()
    assert notice.user_id == admin_id and notice.link_url == f"/digests/{digest.id}/edit"
    assert "AAA mensual" in notice.title

    again = await monthly_drafts.run(db_session, today=business_today(), collector=collect, generator=generate)
    assert again.generated == []
    count = await db_session.scalar(select(func.count()).select_from(WeeklyDigest).where(WeeklyDigest.client_id == on_id))
    assert count == 1


async def test_antes_del_dia_no_hace_nada(db_session, admin_user, monkeypatch):
    await _client(db_session, "AAA pronto", responsible=admin_user.id)
    await db_session.commit()
    monkeypatch.setattr(settings, "MONTHLY_DRAFTS_DAY", 32)
    result = await monthly_drafts.run(db_session, today=business_today(), collector=collect, generator=generate)
    assert result.status == "waiting" and result.generated == []


async def test_un_fallo_de_la_ia_no_guarda_nada_y_se_reintenta(db_session, admin_user):
    client = await _client(db_session, "AAA falla", responsible=admin_user.id)
    client_id = client.id
    await db_session.commit()

    async def broken(raw, tone):
        raise RuntimeError("Claude no responde")

    failed = await monthly_drafts.run(db_session, today=business_today(), collector=collect, generator=broken)
    assert failed.status == "provider_unavailable" and failed.failed == [client_id]
    assert await db_session.scalar(select(func.count()).select_from(WeeklyDigest).where(
        WeeklyDigest.client_id == client_id)) == 0

    retried = await monthly_drafts.run(db_session, today=business_today(), collector=collect, generator=generate)
    assert len(retried.generated) == 1


async def test_reutiliza_el_tono_del_ultimo_resumen(db_session, admin_user):
    client = await _client(db_session, "AAA formal", responsible=admin_user.id)
    db_session.add(WeeklyDigest(client_id=client.id, period_start=business_today().replace(day=1).replace(year=2025),
                                period_end=business_today().replace(day=1).replace(year=2025),
                                status=DigestStatus.draft, tone=DigestTone.formal, content=content(),
                                created_by=admin_user.id))
    await db_session.commit()
    seen = []

    async def remember(raw, tone):
        seen.append(tone)
        return content()

    await monthly_drafts.run(db_session, today=business_today(), collector=collect, generator=remember)
    assert seen == [DigestTone.formal]


async def test_los_indicadores_se_congelan_cuando_el_resumen_sale(db_session, admin_user, monkeypatch):
    client = await _client(db_session, "AAA indicadores", responsible=admin_user.id)
    client.report_profile = "content"
    client.gsc_url = "https://acme.es/"
    start, end = last_closed_monthly_period()
    digest = WeeklyDigest(client_id=client.id, period_start=start, period_end=end, status=DigestStatus.draft,
                          tone=DigestTone.cercano, content=content(), created_by=admin_user.id)
    db_session.add(digest)
    await db_session.commit()
    value = {"clicks": 100}

    async def fake_compute(db, c, s, e, **kwargs):
        return {"status": "ok", "profile": "content", "month": {"start": s.isoformat(), "end": e.isoformat()},
                "previous": {"start": s.isoformat(), "end": e.isoformat()},
                "year_ago": {"start": s.isoformat(), "end": e.isoformat()}, "complete": True,
                "metrics": [{"key": "clicks", "label": "Clics desde Google", "unit": "number",
                             "lower_is_better": False, "value": value["clicks"], "previous": 80, "year_ago": None,
                             "change": 25.0, "year_change": None}]}

    monkeypatch.setattr(digest_kpis, "compute", fake_compute)
    first = await digest_kpis.for_digest(db_session, digest, may_compute=True)
    assert first["metrics"][0]["value"] == 100
    stored = await db_session.get(DigestKpiSnapshot, digest.id)
    assert stored.site_url == "https://acme.es/"

    value["clicks"] = 150
    # Ya salió de la app: se lee lo guardado, aunque las cifras hayan cambiado.
    assert (await digest_kpis.for_digest(db_session, digest, may_compute=False))["metrics"][0]["value"] == 100
    # Aún en borrador: se recalcula.
    assert (await digest_kpis.for_digest(db_session, digest, may_compute=True))["metrics"][0]["value"] == 150
