from __future__ import annotations
from pydantic import BaseModel


class PermissionItem(BaseModel):
    module: str
    can_read: bool = True
    can_write: bool = False


class UserAccess(BaseModel):
    """Qué clientes (None = todos) y qué funciones puede usar una persona."""
    client_ids: list[int] | None = None
    permissions: list[PermissionItem]


class UserPermissionsUpdate(BaseModel):
    permissions: list[PermissionItem]
