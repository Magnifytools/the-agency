from __future__ import annotations
from typing import Literal, Optional

from datetime import datetime
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, field_validator
from backend.db.models import ContractType, ClientStatus
from backend.schemas.client_doc import clean_drive_url
from backend.services.ga4_leads import clean_lead_events
from backend.services.seo_control import clean_brand_terms, clean_page_groups
from backend.services.seo_traffic import SeoTrend

# Tipo de informe del cliente (pestaña Métricas e informe mensual).
ReportProfile = Literal["local", "leads", "ecommerce", "content"]


class ClientCreate(BaseModel):
    name: str
    email: Optional[str] = None
    phone: Optional[str] = None
    company: Optional[str] = None
    website: Optional[str] = None
    contract_type: ContractType = ContractType.monthly
    monthly_budget: Optional[float] = Field(None, ge=0)
    status: ClientStatus = ClientStatus.active
    notes: Optional[str] = None
    is_internal: bool = False
    intermediary_name: Optional[str] = None
    is_intermediary_deal: bool = False
    vat_number: Optional[str] = None
    ga4_property_id: Optional[str] = None
    gsc_url: Optional[str] = None
    # Revenue intelligence
    context: Optional[str] = None


class ClientUpdate(BaseModel):
    name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    company: Optional[str] = None
    website: Optional[str] = None
    contract_type: Optional[ContractType] = None
    monthly_budget: Optional[float] = Field(None, ge=0)
    status: Optional[ClientStatus] = None
    notes: Optional[str] = None
    is_internal: Optional[bool] = None
    vat_number: Optional[str] = None
    ga4_property_id: Optional[str] = None
    gsc_url: Optional[str] = None
    intermediary_name: Optional[str] = None
    is_intermediary_deal: Optional[bool] = None
    # Revenue intelligence
    context: Optional[str] = None
    slack_template: Optional[dict] = None
    # Control SEO: búsquedas que cuentan como "de marca".
    brand_terms: Optional[list[str]] = None

    @field_validator("brand_terms", mode="before")
    @classmethod
    def _brand_terms(cls, value):
        # null = sin términos (la columna no admite NULL).
        if value is not None and not isinstance(value, list):
            raise ValueError("Los términos de marca son una lista")
        return clean_brand_terms(value)

    # Control SEO: grupos de URL [{name, rules: [{type, value}]}].
    seo_page_groups: Optional[list[dict]] = None

    @field_validator("seo_page_groups", mode="before")
    @classmethod
    def _page_groups(cls, value):
        # null = sin grupos (la columna no admite NULL).
        return clean_page_groups(value)

    # Leads por landing (GA4): eventos que cuentan como lead ("generate_lead",
    # "generate_lead_*" = todos los que empiezan así).
    ga4_lead_events: Optional[list[str]] = None

    @field_validator("ga4_lead_events", mode="before")
    @classmethod
    def _lead_events(cls, value):
        # null = vuelve al valor por defecto (la columna no admite NULL).
        return clean_lead_events(value)

    # Tipo de informe: decide las métricas clave de la pestaña Métricas.
    # null = sin definir.
    report_profile: Optional[ReportProfile] = None
    # Carpeta de Google Drive del cliente.
    drive_url: Optional[str] = None

    @field_validator("drive_url")
    @classmethod
    def _drive_url(cls, value):
        return clean_drive_url(value)


class ClientResponse(BaseModel):
    id: int
    name: str
    email: Optional[str] = None
    phone: Optional[str] = None
    company: Optional[str] = None
    website: Optional[str] = None
    contract_type: ContractType
    monthly_budget: Optional[float] = None
    status: ClientStatus
    notes: Optional[str] = None
    ga4_property_id: Optional[str] = None
    gsc_url: Optional[str] = None
    brand_terms: list[str] = Field(default_factory=list)
    seo_page_groups: list[dict] = Field(default_factory=list)
    ga4_lead_events: list[str] = Field(default_factory=lambda: ["generate_lead"])
    report_profile: Optional[ReportProfile] = None
    drive_url: Optional[str] = None
    # Revenue intelligence
    is_internal: bool = False
    intermediary_name: Optional[str] = None
    is_intermediary_deal: bool = False
    vat_number: Optional[str] = None
    context: Optional[str] = None
    slack_template: Optional[dict] = None
    onboarding_intelligence: Optional[dict] = None
    # Engine v1: cliente de Engine enlazado y su enlace (se enlaza desde Ajustes,
    # `PUT /api/clients/{id}/engine/link`; no se escribe con `PUT /api/clients/{id}`).
    engine_client_id: Optional[UUID] = None
    engine_url: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}

    @field_validator("brand_terms", mode="before")
    @classmethod
    def _brand_terms_list(cls, value):
        return value or []

    @field_validator("seo_page_groups", mode="before")
    @classmethod
    def _page_groups_list(cls, value):
        return value or []

    @field_validator("ga4_lead_events", mode="before")
    @classmethod
    def _lead_events_list(cls, value):
        return value or ["generate_lead"]

    # Semáforo SEO (Search Console propio, misma ventana que el estado). No
    # son columnas: los rellena `seo_traffic.attach_seo_traffic` en la lista y
    # en la ficha; sin propiedad o sin datos quedan a null.
    seo_clicks_change_pct: Optional[float] = None
    seo_impressions_change_pct: Optional[float] = None
    seo_trend: Optional[SeoTrend] = None


class ClientDocumentResponse(BaseModel):
    id: int
    client_id: int
    name: str
    description: Optional[str] = None
    topic: Optional[str] = None
    mime_type: str
    size_bytes: int
    created_at: datetime
    model_config = ConfigDict(from_attributes=True)
