"""Documentación del cliente: notas y enlaces por temas, y la carpeta de Drive."""
from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional
from urllib.parse import urlsplit

from pydantic import BaseModel, Field, field_validator, model_validator

DEFAULT_TOPIC = "General"
MAX_BODY = 50_000


def clean_topic(value: Optional[str]) -> str:
    """Un tema: espacios recogidos; vacío = General."""
    return " ".join(value.split()) if value and value.strip() else DEFAULT_TOPIC


def clean_url(value: str) -> str:
    """Enlace http(s) completo; «ejemplo.com/x» se completa con https."""
    value = value.strip()
    if "://" not in value:
        value = f"https://{value}"
    try:
        parts = urlsplit(value)
        host = parts.hostname
    except ValueError as exc:
        raise ValueError("El enlace no es válido") from exc
    if parts.scheme.lower() not in ("http", "https") or not host or "." not in host or any(c.isspace() for c in value):
        raise ValueError("El enlace no es válido")
    if parts.username or parts.password:
        raise ValueError("El enlace lleva un usuario o contraseña: guárdalos en Accesos")
    return f"{parts.scheme.lower()}{value[len(parts.scheme):]}"


def clean_drive_url(value: Optional[str]) -> Optional[str]:
    """La carpeta de Drive del cliente; vacío la quita."""
    if value is None or not value.strip():
        return None
    parts = urlsplit(clean_url(value))
    if parts.scheme != "https" or parts.hostname != "drive.google.com" or not parts.path.strip("/"):
        raise ValueError("Pega el enlace de la carpeta de Google Drive (https://drive.google.com/…)")
    url = f"https://drive.google.com{parts.path}{f'?{parts.query}' if parts.query else ''}"
    if len(url) > 500:
        raise ValueError("El enlace es demasiado largo")
    return url


class _Fields(BaseModel):
    @field_validator("title", mode="before", check_fields=False)
    @classmethod
    def _title(cls, value):
        return " ".join(value.split()) if isinstance(value, str) else value

    @field_validator("body", mode="before", check_fields=False)
    @classmethod
    def _body(cls, value):
        return (value.strip() or None) if isinstance(value, str) else value

    @field_validator("topic", mode="before", check_fields=False)
    @classmethod
    def _topic(cls, value):
        return clean_topic(value) if value is None or isinstance(value, str) else value

    @field_validator("url", mode="after", check_fields=False)
    @classmethod
    def _url(cls, value):
        return clean_url(value) if value and value.strip() else None


class ClientDocCreate(_Fields):
    kind: Literal["note", "link"]
    topic: str = Field(default=DEFAULT_TOPIC, max_length=60)
    title: str = Field(min_length=1, max_length=200)
    body: Optional[str] = Field(default=None, max_length=MAX_BODY)
    url: Optional[str] = Field(default=None, max_length=1900)
    pinned: bool = False

    @model_validator(mode="after")
    def _content(self):
        if self.kind == "link" and not self.url:
            raise ValueError("Falta el enlace")
        if self.kind == "note" and not self.body:
            raise ValueError("Escribe el texto de la nota")
        if self.kind == "note" and self.url:
            raise ValueError("Una nota no lleva enlace propio: ponlo en el texto")
        return self


class ClientDocUpdate(_Fields):
    """Campos parciales. El tipo no cambia."""
    model_config = {"extra": "forbid"}

    topic: Optional[str] = Field(default=None, max_length=60)
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    body: Optional[str] = Field(default=None, max_length=MAX_BODY)
    url: Optional[str] = Field(default=None, max_length=1900)
    pinned: Optional[bool] = None


class ClientDocResponse(BaseModel):
    id: int
    client_id: int
    kind: Literal["note", "link"]
    topic: str
    title: str
    body: Optional[str] = None
    url: Optional[str] = None
    pinned: bool
    created_at: datetime
    updated_at: datetime
    updated_by_name: Optional[str] = None


class ClientDocumentUpdate(BaseModel):
    """Archivo: cambiar su tema o su descripción (el contenido no se edita)."""
    model_config = {"extra": "forbid"}

    topic: Optional[str] = Field(default=None, max_length=60)
    description: Optional[str] = Field(default=None, max_length=2000)

    @field_validator("topic", mode="before")
    @classmethod
    def _topic(cls, value):
        return clean_topic(value) if value is None or isinstance(value, str) else value

    @field_validator("description", mode="before")
    @classmethod
    def _description(cls, value):
        return (value.strip() or None) if isinstance(value, str) else value
