import { ga4Number } from "@/lib/ga4"
import type { KeyMetric, MetricsPreset, MetricsQuery, PageSpeedCategory } from "@/lib/types"

/** Periodos rápidos de la pestaña Métricas, en el orden en que se enseñan. */
export const METRICS_PRESETS: { value: Exclude<MetricsPreset, "custom">; label: string }[] = [
  { value: "7d", label: "7 días" },
  { value: "28d", label: "28 días" },
  { value: "90d", label: "90 días" },
  { value: "last_month", label: "Mes pasado" },
]

const number = (value: number, digits = 0) =>
  value.toLocaleString("es-ES", { minimumFractionDigits: digits, maximumFractionDigits: digits })

/** Valor de una métrica clave con su unidad ("1.234", "3,25 %", "12,4"). Los miles se
 * agrupan siempre (es-ES no agrupa 4 cifras: "1234"). */
export function formatMetricValue(metric: Pick<KeyMetric, "unit" | "value">): string {
  const { value, unit } = metric
  if (value == null) return "—"
  if (unit === "percent") return `${number(value, 2)} %`
  if (unit === "position") return number(value, 1)
  return ga4Number(value)
}

/** Cambio para `DeltaBadge`: sufijo y decimales según sea % o puntos. */
export function metricDeltaProps(metric: Pick<KeyMetric, "unit" | "change_kind">) {
  if (metric.change_kind === "pct") return { suffix: "%", digits: 1 }
  return metric.unit === "percent" ? { suffix: " pp", digits: 2 } : { suffix: "", digits: 1 }
}

/** El cambio de una posición es bueno cuando baja: `DeltaBadge` lo pinta en verde con `invert`. */
export function metricIsInverted(metric: Pick<KeyMetric, "lower_is_better">): boolean {
  return metric.lower_is_better
}

/** "1–28 nov 2026" o "28 oct – 24 nov 2026". */
export function formatRange(start: string, end: string): string {
  const s = new Date(`${start}T12:00:00`)
  const e = new Date(`${end}T12:00:00`)
  const sameYear = s.getFullYear() === e.getFullYear()
  const sameMonth = sameYear && s.getMonth() === e.getMonth()
  const endText = e.toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" })
  if (sameMonth) return `${s.getDate()}–${endText}`
  const startText = s.toLocaleDateString("es-ES", sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" })
  return `${startText} – ${endText}`
}

/** Parámetros de la API; un rango propio incompleto no se pide. */
export function metricsParams(preset: MetricsPreset, start: string, end: string): MetricsQuery | null {
  if (preset !== "custom") return { preset }
  if (!start || !end || start > end) return null
  return { preset, start, end }
}

/** Ayer en hora local (último día admitido en un rango propio). */
export function yesterday(today = new Date()): string {
  const d = new Date(today)
  d.setDate(d.getDate() - 1)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export const SPEED_LABEL: Record<Exclude<PageSpeedCategory, null>, string> = {
  FAST: "Buena",
  AVERAGE: "Mejorable",
  SLOW: "Mala",
}

export const SPEED_CLASS: Record<Exclude<PageSpeedCategory, null>, string> = {
  FAST: "text-green-600",
  AVERAGE: "text-amber-500",
  SLOW: "text-red-500",
}

/** Color de la nota de Lighthouse (umbrales de Google: 90 y 50). */
export function scoreCategory(score: number | null): PageSpeedCategory {
  if (score == null) return null
  if (score >= 90) return "FAST"
  if (score >= 50) return "AVERAGE"
  return "SLOW"
}

/** "2,4 s" / "180 ms" / "0,05" (CLS sin unidad). */
export function formatSpeed(key: string, value: number | undefined): string {
  if (value == null) return "—"
  if (key === "cls") return number(value, 2)
  if (value >= 1000) return `${number(value / 1000, 1)} s`
  return `${number(Math.round(value))} ms`
}

/** Mensaje de un bloque sin datos importados. */
export function sourceMessage(source: "search" | "analytics", status: "no_property" | "not_synced"): string {
  if (source === "search") {
    return status === "no_property"
      ? "Sin propiedad de Search Console: se pone en la Configuración del cliente."
      : "Importando Search Console: estará tras la próxima pasada diaria."
  }
  return status === "no_property"
    ? "Sin propiedad de GA4: se pone en la Configuración del cliente."
    : "Importando GA4: estará tras la próxima pasada diaria."
}
