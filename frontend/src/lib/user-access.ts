import type { UserAccess, UserPermission } from "@/lib/types"

export interface AccessModule {
  key: string
  label: string
  group: string
  hint: string
}

/** Funciones que se pueden dar a quien sólo entra en unos clientes. Gemelo de
 *  LIMITED_MODULES en backend/services/client_access.py. */
export const LIMITED_MODULES: (AccessModule & { write?: string })[] = [
  { key: "clients", label: "Métricas", group: "Funciones", hint: "Google, Analytics, ficha de Google y velocidad de su web" },
  { key: "digests", label: "Reportes", group: "Funciones", hint: "Sólo los que ya se han entregado. Los borradores no se ven" },
  { key: "projects", label: "Proyectos", group: "Funciones", hint: "Hoja de ruta y avance. Sin horas ni importes" },
  { key: "tasks", label: "Tareas", group: "Funciones", hint: "Título, descripción, estado y responsable de TODAS las tareas del cliente (abiertas y hechas en 30 días). Sin comentarios ni horas", write: "Crear y cambiar estado" },
  { key: "web", label: "Web", group: "Funciones", hint: "Si su web responde y cuándo caducan dominio y certificado" },
]

export type PermissionState = Record<string, { read: boolean; write: boolean }>

export interface AccessState {
  limited: boolean
  clientIds: number[]
  permissions: PermissionState
}

export const EMPTY_ACCESS: AccessState = { limited: false, clientIds: [], permissions: {} }

export function accessState(access: UserAccess): AccessState {
  return {
    limited: access.client_ids !== null,
    clientIds: access.client_ids ?? [],
    permissions: Object.fromEntries(access.permissions.map((p) => [p.module, { read: p.can_read, write: p.can_write }])),
  }
}

/** Lo que se envía: con límite, sólo las funciones preparadas y escribir sólo donde se puede. */
export function accessPayload(state: AccessState, known: Set<string>): UserAccess {
  const limited = new Map(LIMITED_MODULES.map((m) => [m.key, m]))
  const permissions: UserPermission[] = Object.entries(state.permissions)
    .filter(([module, v]) => (state.limited ? limited.has(module) : known.has(module)) && (v.read || v.write))
    .map(([module, v]) => ({ module, can_read: v.read, can_write: v.write && (!state.limited || !!limited.get(module)?.write) }))
  return { client_ids: state.limited ? state.clientIds : null, permissions }
}

export function togglePermission(state: PermissionState, module: string, field: "read" | "write"): PermissionState {
  const current = state[module] || { read: false, write: false }
  const next = { ...current, [field]: !current[field] }
  // Escribir implica leer; dejar de leer quita también escribir.
  if (field === "write" && next.write) next.read = true
  if (field === "read" && !next.read) next.write = false
  return { ...state, [module]: next }
}

/** Qué falta para poder guardar un acceso limitado; null si está completo. */
export function limitedAccessProblem(state: AccessState): string | null {
  if (!state.limited) return null
  if (state.clientIds.length === 0) return "Elige al menos un cliente."
  if (!LIMITED_MODULES.some((m) => state.permissions[m.key]?.read)) return "Elige al menos una función."
  return null
}
