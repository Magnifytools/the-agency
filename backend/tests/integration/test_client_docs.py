"""Documentación del cliente contra Postgres real: notas, enlaces, archivos,
carpeta de Drive, permisos, buscador y Deshacer."""
from __future__ import annotations

import pytest
import pytest_asyncio
from sqlalchemy import select

from backend.db.models import ChangeLog, Client, ClientDocEntry, ClientStatus

pytestmark = pytest.mark.integration

DRIVE = "https://drive.google.com/drive/folders/1AbC?usp=sharing"


@pytest_asyncio.fixture
async def sage(db_session):
    client = Client(name="Sage", status=ClientStatus.active)
    db_session.add_all([client, Client(name="Otro", status=ClientStatus.active)])
    await db_session.commit()
    return client


async def test_notas_y_enlaces_por_temas(admin_client, sage):
    base = f"/api/clients/{sage.id}/docs"
    note = await admin_client.post(base, json={
        "kind": "note", "topic": "  Diseño   y marca ", "title": " Tono de voz ", "body": "De tú, sin tecnicismos.",
    })
    assert note.status_code == 201, note.text
    assert (note.json()["topic"], note.json()["title"]) == ("Diseño y marca", "Tono de voz")
    assert note.json()["updated_by_name"] == "Admin Integration"
    link = (await admin_client.post(base, json={"kind": "link", "title": "Brief", "url": "docs.google.com/document/d/1"})).json()
    assert (link["topic"], link["url"]) == ("General", "https://docs.google.com/document/d/1")
    await admin_client.post(base, json={"kind": "note", "topic": "Diseño y marca", "title": "Colores", "body": "Verde"})

    patched = await admin_client.patch(f"{base}/{note.json()['id']}", json={"pinned": True})
    assert patched.status_code == 200 and patched.json()["pinned"] is True
    # Por tema; dentro, lo fijado primero.
    assert [d["title"] for d in (await admin_client.get(base)).json()] == ["Tono de voz", "Colores", "Brief"]

    for bad in (
        {"kind": "note", "title": "Vacía"},
        {"kind": "link", "title": "Sin enlace"},
        {"kind": "link", "title": "Peligroso", "url": "javascript:alert(1)"},
        {"kind": "link", "title": "Con clave", "url": "https://ana:secreto@sitio.com"},
        {"kind": "note", "title": "   ", "body": "x"},
    ):
        assert (await admin_client.post(base, json=bad)).status_code == 422, bad
    assert (await admin_client.patch(f"{base}/{link['id']}", json={"url": ""})).status_code == 422
    assert (await admin_client.patch(f"{base}/{note.json()['id']}", json={"body": " "})).status_code == 422
    assert (await admin_client.patch(f"{base}/{note.json()['id']}", json={"kind": "link"})).status_code == 422
    # Con el id de otro cliente no se llega.
    assert (await admin_client.patch(f"/api/clients/{sage.id + 1}/docs/{link['id']}", json={"title": "x"})).status_code == 404
    assert (await admin_client.get("/api/clients/999999/docs")).status_code == 404


async def test_permisos(make_member_client, admin_client, sage):
    base = f"/api/clients/{sage.id}/docs"
    entry = (await admin_client.post(base, json={"kind": "note", "title": "Nota", "body": "x"})).json()
    reader = await make_member_client([("clients", True, False)])
    assert len((await reader.get(base)).json()) == 1
    assert (await reader.post(base, json={"kind": "note", "title": "No", "body": "x"})).status_code == 403
    assert (await reader.patch(f"{base}/{entry['id']}", json={"title": "No"})).status_code == 403
    assert (await reader.delete(f"{base}/{entry['id']}")).status_code == 403
    outsider = await make_member_client([("tasks", True, True)])
    assert (await outsider.get(base)).status_code == 403
    assert (await outsider.get("/api/search", params={"q": "nota"})).json()["docs"] == []


async def test_los_archivos_entran_en_los_mismos_temas(admin_client, sage):
    base = f"/api/clients/{sage.id}/documents"
    doc = await admin_client.post(base, files={"file": ("contrato.pdf", b"%PDF-1.4", "application/pdf")}, data={"topic": "Contratos"})
    assert doc.status_code == 201, doc.text
    assert doc.json()["topic"] == "Contratos"
    moved = await admin_client.patch(f"{base}/{doc.json()['id']}", json={"topic": "Legal", "description": "Firmado"})
    assert moved.status_code == 200, moved.text
    listed = (await admin_client.get(base)).json()
    assert [(d["name"], d["topic"], d["description"]) for d in listed] == [("contrato.pdf", "Legal", "Firmado")]
    assert (await admin_client.get(f"{base}/{doc.json()['id']}/download")).content == b"%PDF-1.4"


async def test_carpeta_de_drive(admin_client, sage):
    url = f"/api/clients/{sage.id}"
    assert (await admin_client.put(url, json={"drive_url": f"  {DRIVE} "})).json()["drive_url"] == DRIVE
    assert (await admin_client.get(url)).json()["drive_url"] == DRIVE
    for bad in ("https://example.com/drive", "https://drive.google.com", "https://drive.google.com.evil.test/x", "http://drive.google.com/x"):
        assert (await admin_client.put(url, json={"drive_url": bad})).status_code == 422, bad
    assert (await admin_client.put(url, json={"drive_url": ""})).json()["drive_url"] is None


async def test_el_buscador_encuentra_notas_enlaces_archivos_y_drive(admin_client, sage):
    base = f"/api/clients/{sage.id}"
    await admin_client.post(f"{base}/docs", json={"kind": "note", "title": "Tono de voz", "body": "Nunca decir «solución» en Navidad"})
    await admin_client.post(f"{base}/docs", json={"kind": "link", "topic": "Diseño", "title": "Guía de estilo", "url": "https://figma.com/file/x"})
    await admin_client.post(f"{base}/documents", files={"file": ("contrato_2026.pdf", b"%PDF-1.4", "application/pdf")})
    await admin_client.put(base, json={"drive_url": DRIVE})

    async def found(q):
        return [(d["kind"], d["title"], d["client_name"]) for d in (await admin_client.get("/api/search", params={"q": q})).json()["docs"]]

    assert await found("SOLUCION") == [("note", "Tono de voz", "Sage")]
    assert await found("guia sage") == [("link", "Guía de estilo", "Sage")]
    assert await found("figma") == [("link", "Guía de estilo", "Sage")]
    assert await found("contrato_") == [("file", "contrato_2026.pdf", "Sage")]
    assert await found("drive sage") == [("drive", "Carpeta de Drive", "Sage")]
    assert await found("guia otro") == []
    # Buscar un cliente no vuelca toda su documentación.
    assert await found("sage") == []


async def test_borrar_se_puede_deshacer(admin_client, sage, db_session):
    base = f"/api/clients/{sage.id}/docs"
    entry = (await admin_client.post(base, json={"kind": "note", "title": "Accesos del equipo", "body": "Texto largo"})).json()
    assert (await admin_client.delete(f"{base}/{entry['id']}")).status_code == 204
    change = (await db_session.execute(select(ChangeLog).order_by(ChangeLog.id.desc()).limit(1))).scalar_one()
    undone = await admin_client.post(f"/api/changes/{change.id}/undo")
    assert undone.status_code == 200, undone.text
    restored = await db_session.scalar(select(ClientDocEntry).where(ClientDocEntry.id == entry["id"]))
    assert restored is not None and restored.body == "Texto largo"
