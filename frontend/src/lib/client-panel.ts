import type { ClientPanelDays, ClientSearchItem, ClientStatusRow } from "@/lib/types"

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
  { value: "all", label: "Todos" },
  { value: "up", label: "Suben" },
  { value: "stable", label: "Estables" },
  { value: "down", label: "Bajan" },
]

export type PanelSort = "drops" | "gains" | "clicks" | "status" | "name"
export const PANEL_SORTS: { value: PanelSort; label: string }[] = [
  { value: "drops", label: "Mayores caídas primero" },
  { value: "gains", label: "Mayores subidas primero" },
  { value: "clicks", label: "Más clics primero" },
  { value: "status", label: "Lo que pide actuar primero" },
  { value: "name", label: "Nombre (A-Z)" },
]

export function parsePeriod(value: string | null): ClientPanelDays {
  return PANEL_PERIODS.find((p) => String(p.days) === value)?.days ?? 28
}
export function parseTrend(value: string | null): PanelTrend {
  return PANEL_TRENDS.find((t) => t.value === value)?.value ?? "all"
}
export function parseSort(value: string | null): PanelSort {
  return PANEL_SORTS.find((s) => s.value === value)?.value ?? "drops"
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
