import { formatShortDay } from "@/lib/seo-control"
import type { ClientNextStep, ClientPanelDays, ClientSearchItem, ClientStatusRow } from "@/lib/types"

// Panel de clientes: junta el estado de cada cliente (cartera) con su tráfico de
// Google y decide qué tarjetas salen y en qué orden.

export interface PanelRow {
  status: ClientStatusRow
  item: ClientSearchItem | null
}

export const PANEL_PERIODS: { days: ClientPanelDays; label: string }[] = [
  { days: 7, label: "7 días" },
  { days: 28, label: "28 días" },
  { days: 90, label: "3 meses" },
]

export type PanelTrend = "all" | "up" | "stable" | "down"
export const PANEL_TRENDS: { value: PanelTrend; label: string }[] = [
  { value: "all", label: "Todo el tráfico" },
  { value: "up", label: "Suben" },
  { value: "stable", label: "Estables" },
  { value: "down", label: "Bajan" },
]

export type PanelHealth = "all" | "pending" | "ok"
export const PANEL_HEALTH: { value: PanelHealth; label: string }[] = [
  { value: "all", label: "Todos" },
  { value: "pending", label: "Con incidencias" },
  { value: "ok", label: "Al día" },
]

export type PanelSort = "drops" | "gains" | "clicks" | "status" | "name"
export const PANEL_SORTS: { value: PanelSort; label: string }[] = [
  { value: "status", label: "Lo que pide atención primero" },
  { value: "drops", label: "Mayores caídas primero" },
  { value: "gains", label: "Mayores subidas primero" },
  { value: "clicks", label: "Más clics primero" },
  { value: "name", label: "Nombre (A-Z)" },
]

export function parsePeriod(value: string | null): ClientPanelDays {
  return PANEL_PERIODS.find((p) => String(p.days) === value)?.days ?? 28
}
export function parseTrend(value: string | null): PanelTrend {
  return PANEL_TRENDS.find((t) => t.value === value)?.value ?? "all"
}
export function parseSort(value: string | null): PanelSort {
  return PANEL_SORTS.find((s) => s.value === value)?.value ?? "status"
}
export function parseHealth(value: string | null): PanelHealth {
  return PANEL_HEALTH.find((h) => h.value === value)?.value ?? "all"
}

/** Une por cliente; el orden de entrada es el de la cartera (lo urgente primero). */
export function panelRows(status: ClientStatusRow[], items: ClientSearchItem[] | undefined): PanelRow[] {
  const byClient = new Map(items?.map((item) => [item.client_id, item]))
  return status.map((row) => ({ status: row, item: byClient.get(row.client_id) ?? null }))
}

/** Grupo del filtro: la caída fuerte es también una bajada. null = sin comparación o con datos parados. */
export function trendGroup(item: ClientSearchItem | null): Exclude<PanelTrend, "all"> | null {
  const trend = item?.stale ? null : item?.search?.trend
  if (!trend) return null
  return trend === "drop_alert" ? "down" : trend
}

export const needsAttention = (row: ClientStatusRow) => row.status === "act" || row.status === "watch"

/** «Sin datos» no es una incidencia ni está al día: sólo sale en Todos. */
export function filterHealth(rows: PanelRow[], health: PanelHealth): PanelRow[] {
  if (health === "all") return rows
  return rows.filter(({ status }) => health === "ok" ? status.status === "ok" : needsAttention(status))
}

export interface StepView {
  /** Qué hacer, en una frase; null cuando el motivo ya lo dice todo. */
  text: string | null
  owner: string | null
  when: string | null
  action: { label: string; href: string }
}

/** Texto, responsable, fecha y enlace directo del siguiente paso. */
export function stepView(row: ClientStatusRow): StepView {
  const base = `/clients/${row.client_id}`
  const step = row.next_step
  if (!step) return { text: null, owner: null, when: null, action: { label: "Abrir ficha", href: base } }
  const day = step.date && formatShortDay(step.date)
  const late = row.digests?.some((digest) => `digest_${digest.cadence}` === step.kind && digest.state === "late")
  const [when, label, href] = ({
    overdue: ["Venció el", "Abrir tarea", `/tasks?task=${step.task_id}`],
    followup: ["Seguimiento del", "Abrir tarea", `/tasks?task=${step.task_id}`],
    next: ["Para el", "Abrir tarea", `/tasks?task=${step.task_id}`],
    digest_monthly: [late ? "Tocaba el" : "Para el", "Ir al reporte", `/digests?client_id=${row.client_id}&tipo=mensual`],
    digest_weekly: [late ? "Tocaba el" : "Para el", "Ir al reporte", `/digests?client_id=${row.client_id}&tipo=semanal`],
    budget: ["", "Ver horas", `${base}?tab=panel`],
    web_down: ["Desde el", "Ver la web", `${base}?tab=web`],
    web_blocked: ["Desde el", "Ver la web", `${base}?tab=web`],
    web_changes: ["", "Revisar cambios", `${base}?tab=web`],
    seo: ["Datos hasta el", "Ver cronograma", `${base}?tab=control_seo&vista=cronograma`],
    seo_stale: ["Datos hasta el", "Ver Control SEO", `${base}?tab=control_seo`],
  } satisfies Record<ClientNextStep["kind"], [string, string, string]>)[step.kind]
  const title = step.kind === "next" && step.title ? `Próxima tarea: ${step.title}` : step.title
  const extra = step.waiting_for ? `esperando ${step.waiting_for}` : step.blocked_by ? `bloqueada por «${step.blocked_by.title}»` : null
  return {
    text: [title, extra].filter(Boolean).join(" · ") || null,
    owner: step.owner ?? (step.owner_visible ? "Sin responsable" : null),
    when: day ? `${when} ${day}` : null,
    // Lo que desbloquea la tarea es la otra: el botón va allí.
    action: step.blocked_by ? { label: "Ver bloqueo", href: `/tasks?task=${step.blocked_by.id}` } : { label, href },
  }
}

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()

export function searchRows(rows: PanelRow[], text: string): PanelRow[] {
  const needle = plain(text.trim())
  if (!needle) return rows
  return rows.filter(({ status, item }) =>
    plain(status.client_name).includes(needle) || (panelDomain(item) ?? "").includes(needle))
}

export function trendCounts(rows: PanelRow[]): Record<PanelTrend, number> {
  const counts = { all: rows.length, up: 0, stable: 0, down: 0 }
  for (const row of rows) {
    const group = trendGroup(row.item)
    if (group) counts[group] += 1
  }
  return counts
}

const byName = (a: PanelRow, b: PanelRow) => a.status.client_name.localeCompare(b.status.client_name, "es")

/** Quien no tiene la cifra, o la tiene de otra fecha, va siempre al final. */
export function sortRows(rows: PanelRow[], sort: PanelSort): PanelRow[] {
  if (sort === "status") return rows
  if (sort === "name") return [...rows].sort(byName)
  const value = (row: PanelRow) => row.item?.stale ? null : (sort === "clicks" ? row.item?.search?.clicks : row.item?.search?.clicks_change_pct) ?? null
  const direction = sort === "drops" ? 1 : -1
  return [...rows].sort((a, b) => {
    const [x, y] = [value(a), value(b)]
    if (x === null || y === null) return x === y ? byName(a, b) : x === null ? 1 : -1
    return (x - y) * direction || byName(a, b)
  })
}

/** "sage.com/es-es": la propiedad de Search Console sin protocolo ni www; sin ella, la web. */
export function panelDomain(item: Pick<ClientSearchItem, "site_url" | "website"> | null): string | null {
  const raw = (item?.site_url || item?.website)?.trim()
  if (!raw) return null
  return raw.replace(/^sc-domain:/i, "").replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "").toLowerCase() || null
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter((word) => /^[\p{L}\p{N}]/u.test(word))
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase()
}

/** Color estable por cliente (tono HSL) para reconocer la tarjeta de un vistazo. */
export function clientHue(clientId: number): number {
  return (clientId * 137) % 360
}

/** Puntos de una polilínea en un lienzo de ancho × alto, desde cero (una caída se ve como lo que es). */
export function linePoints(series: number[], width: number, height: number): string {
  const max = Math.max(...series, 0)
  const step = series.length > 1 ? width / (series.length - 1) : 0
  return series.map((value, i) => `${(i * step).toFixed(1)},${(max ? height - (value / max) * height : height).toFixed(1)}`).join(" ")
}

export function togglePin(pins: number[], clientId: number): number[] {
  return pins.includes(clientId) ? pins.filter((id) => id !== clientId) : [...pins, clientId]
}
