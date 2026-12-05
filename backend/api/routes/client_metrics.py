"""Pestaña Métricas de la ficha del cliente (estilo Site Kit).

Lectura del módulo `clients`, con el mismo 404 que `/{id}/status`:
- `GET /{id}/metrics`: lo importado (Search Console y GA4) del periodo, sus
  comparaciones y las métricas clave según el tipo de informe.
- `GET /{id}/metrics/analytics`: canales, landings y ecommerce de GA4 en vivo.
- `POST /{id}/metrics/pagespeed`: velocidad de la web (PageSpeed Insights). POST
  a propósito: gasta cuota y tarda ~20 s; no debe repetirse sola.

Fuera del MCP y de la IA: el detalle de Search Console no sale de la app.
"""
from __future__ import annotations

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api.deps import get_client_or_404, require_module
from backend.core.rate_limiter import metrics_live_limiter
from backend.db.database import get_db
from backend.db.models import User
from backend.services import client_metrics, ga4_live, pagespeed

router = APIRouter(prefix="/api/clients", tags=["client-metrics"])

LIVE_LIMIT_PER_MINUTE = 20


def _error(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})


@router.get("/{client_id}/metrics")
async def client_metrics_summary(
    client_id: int,
    preset: client_metrics.Preset = Query("28d"),
    start: Optional[date] = Query(None),
    end: Optional[date] = Query(None),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_module("clients")),
):
    client = await get_client_or_404(client_id, db)
    try:
        return await client_metrics.summary(db, client, preset=preset, start=start, end=end)
    except client_metrics.MetricsError as exc:
        raise _error(exc.status, exc.code, exc.message) from exc


@router.get("/{client_id}/metrics/analytics")
async def client_metrics_analytics(
    client_id: int,
    preset: client_metrics.Preset = Query("28d"),
    start: Optional[date] = Query(None),
    end: Optional[date] = Query(None),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_module("clients")),
):
    client = await get_client_or_404(client_id, db)
    metrics_live_limiter.check(user.id, LIVE_LIMIT_PER_MINUTE, 60)
    try:
        return await client_metrics.live_analytics(db, client, preset=preset, start=start, end=end)
    except client_metrics.MetricsError as exc:
        raise _error(exc.status, exc.code, exc.message) from exc
    except ga4_live.Ga4LiveError as exc:
        raise _error(exc.status, exc.code, exc.message) from exc


class PageSpeedRequest(BaseModel):
    strategy: pagespeed.Strategy = "mobile"
    refresh: bool = False


@router.post("/{client_id}/metrics/pagespeed")
async def client_metrics_pagespeed(
    client_id: int,
    body: PageSpeedRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_module("clients")),
):
    client = await get_client_or_404(client_id, db)
    url = (client.website or "").strip()
    await db.commit()  # no se tiene la conexión abierta mientras mide Google
    if not url:
        raise _error(409, "no_website", "El cliente no tiene web (se pone en la ficha).")
    if "://" not in url:
        url = f"https://{url}"
    metrics_live_limiter.check(user.id, LIVE_LIMIT_PER_MINUTE, 60)
    try:
        return await pagespeed.run(url, strategy=body.strategy, refresh=body.refresh)
    except pagespeed.PageSpeedError as exc:
        raise _error(exc.status, exc.code, exc.message) from exc
