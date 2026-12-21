/**
 * Cronograma de causas (Control SEO → Cronograma): cuentas puras.
 *
 * - Fechas como días UTC (`dayNumber`), sin horas: el eje es de días.
 * - Estado semanal de cada sección o grupo frente a «lo normal»: su media de
 *   clics al día de las 8 semanas antes del tramo de caída marcado (sin tramo,
 *   las 8 primeras semanas con detalle). Umbrales acordados con David
 *   (21 dic 2026): hundido ≤ −40 %, a medias entre −15 y −40 %, por encima
 *   ≥ +15 %.
 * - Filas: cada suceso va a su fila (`lane`) y, dentro, a su sub-fila (`row`);
 *   los que se solapan se apilan en pistas.
 */
import type { SeoTimelineEvent, SeoTimelineLane, SeoTimelineSegment } from "@/lib/types"

export const SEGMENT_THRESHOLDS = { sunk: -0.4, partial: -0.15, above: 0.15 } as const
export const BASELINE_WEEKS = 8
export const MIN_BASELINE_WEEKS = 2
export const MIN_WEEK_DAYS = 3
export const MAX_LINES = 3
/** Colores de las secciones que se ven como línea en la gráfica. */
export const LINE_COLORS = ["#ea580c", "#0891b2", "#9333ea"]

export function eventKey(event: SeoTimelineEvent): string {
  return `${event.kind}:${event.id ?? event.title}:${event.date}`
}

export type SegmentState = "sunk" | "partial" | "normal" | "above"

export const SEGMENT_STATE_LABEL: Record<SegmentState, string> = {
  sunk: "Hundido",
  partial: "A medias",
  normal: "Normal",
  above: "Por encima de lo normal",
}

export const SEGMENT_STATE_COLOR: Record<SegmentState, string> = {
  sunk: "#dc2626",
  partial: "#f59e0b",
  normal: "#16a34a",
  above: "#2563eb",
}

export const LANES: { id: SeoTimelineLane; label: string; hint?: string }[] = [
  { id: "google", label: "Google", hint: "Search Status Dashboard" },
  { id: "web", label: "Web y plantillas" },
  { id: "tecnico", label: "SEO técnico" },
  { id: "contenido", label: "Contenido" },
  { id: "servidor", label: "Servidor y disponibilidad" },
  { id: "tareas", label: "Tareas" },
  { id: "otros", label: "Otros" },
]

/** Filas en las que se puede guardar una nota (las de sucesos detectados, no). */
export const NOTE_LANES: { id: Exclude<SeoTimelineLane, "google" | "tareas">; label: string }[] = [
  { id: "web", label: "Web y plantillas" },
  { id: "tecnico", label: "SEO técnico" },
  { id: "contenido", label: "Contenido" },
  { id: "servidor", label: "Servidor y disponibilidad" },
  { id: "otros", label: "Otros" },
]

export const CERTAINTY_LABEL = {
  confirmed: "Comprobado",
  suspected: "Sospecha, falta comprobarlo",
  since_unknown: "Lo vi ese día; no sé desde cuándo",
} as const

export const PERIODS = [3, 6, 12, 16] as const
export type TimelinePeriod = (typeof PERIODS)[number]

// ── Días ─────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000

export function dayNumber(day: string): number {
  const [y, m, d] = day.split("-").map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS)
}

export function dayString(n: number): string {
  return new Date(n * DAY_MS).toISOString().slice(0, 10)
}

export function isDay(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  return dayString(dayNumber(value)) === value
}

/** Lunes de la semana del día (0 = lunes). */
export function mondayOf(n: number): number {
  const weekday = (new Date(n * DAY_MS).getUTCDay() + 6) % 7
  return n - weekday
}

export function formatShortDay(day: string): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString("es-ES", { day: "numeric", month: "short" })
}

export function formatLongDay(day: string): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString("es-ES", {
    weekday: "short", day: "numeric", month: "short", year: "numeric",
  })
}

// ── Tramo de caída en la URL (`caida=AAAA-MM-DD..AAAA-MM-DD`) ─────────

export interface DayRange { start: string; end: string }

export function parseRange(value: string | null): DayRange | null {
  if (!value) return null
  const [start, end] = value.split("..")
  if (!isDay(start) || !isDay(end)) return null
  return dayNumber(start) <= dayNumber(end) ? { start, end } : { start: end, end: start }
}

export function formatRangeParam(range: DayRange): string {
  return `${range.start}..${range.end}`
}

// ── Series ───────────────────────────────────────────────────────────

/** Media móvil de `window` días (la de cada día incluye los anteriores); null hasta tener la ventana. */
export function rollingMean(values: number[], window = 7): (number | null)[] {
  const out: (number | null)[] = []
  let sum = 0
  values.forEach((value, i) => {
    sum += value
    if (i >= window) sum -= values[i - window]
    out.push(i >= window - 1 ? sum / window : null)
  })
  return out
}

/** Media de clics al día en el tramo y en los `before` días anteriores. */
export function dropSummary(daily: { date: string; clicks: number }[], range: DayRange, before = 28) {
  const start = dayNumber(range.start)
  const end = dayNumber(range.end)
  let inSum = 0, inDays = 0, prevSum = 0, prevDays = 0
  for (const row of daily) {
    const n = dayNumber(row.date)
    if (n >= start && n <= end) { inSum += row.clicks; inDays += 1 }
    else if (n < start && n >= start - before) { prevSum += row.clicks; prevDays += 1 }
  }
  const during = inDays ? inSum / inDays : null
  const previous = prevDays ? prevSum / prevDays : null
  const change = during != null && previous ? during / previous - 1 : null
  return { during, previous, change, days: end - start + 1, previousDays: prevDays }
}

// ── Estado semanal de secciones y grupos ─────────────────────────────

export interface SegmentWeek {
  start: string // lunes
  days: number // días con detalle dentro de la semana
  clicks: number
  perDay: number | null // null si la semana tiene menos de MIN_WEEK_DAYS días
  state: SegmentState | null
  change: number | null
}

export function segmentState(change: number): SegmentState {
  if (change <= SEGMENT_THRESHOLDS.sunk) return "sunk"
  if (change <= SEGMENT_THRESHOLDS.partial) return "partial"
  if (change >= SEGMENT_THRESHOLDS.above) return "above"
  return "normal"
}

/**
 * Semanas (lunes-domingo) de una sección con su estado frente a lo normal.
 * `clicks[i]` es el día `detailStart + i`.
 */
export function segmentWeeks(clicks: number[], detailStart: string, drop: DayRange | null): {
  weeks: SegmentWeek[]
  baseline: number | null
} {
  const first = dayNumber(detailStart)
  const last = first + clicks.length - 1
  const weeks: SegmentWeek[] = []
  for (let monday = mondayOf(first); monday <= last; monday += 7) {
    let sum = 0, days = 0
    for (let n = Math.max(monday, first); n <= Math.min(monday + 6, last); n++) {
      sum += clicks[n - first]
      days += 1
    }
    weeks.push({ start: dayString(monday), days, clicks: sum,
      perDay: days >= MIN_WEEK_DAYS ? sum / days : null, state: null, change: null })
  }
  const usable = weeks.filter((w) => w.perDay != null)
  const dropStart = drop ? dayNumber(drop.start) : null
  const pool = dropStart != null && dropStart > first
    ? usable.filter((w) => dayNumber(w.start) + 6 < dropStart).slice(-BASELINE_WEEKS)
    : usable.slice(0, BASELINE_WEEKS)
  if (pool.length < MIN_BASELINE_WEEKS) return { weeks, baseline: null }
  const baseline = pool.reduce((s, w) => s + w.clicks, 0) / pool.reduce((s, w) => s + w.days, 0)
  for (const week of weeks) {
    if (week.perDay == null) continue
    if (baseline === 0) {
      week.change = null
      week.state = week.perDay > 0 ? "above" : "normal"
    } else {
      week.change = week.perDay / baseline - 1
      week.state = segmentState(week.change)
    }
  }
  return { weeks, baseline }
}

/** Serie diaria de una sección alineada con `days` (null fuera del detalle). */
export function alignSegment(segment: SeoTimelineSegment, detailStart: string, days: string[]): (number | null)[] {
  const first = dayNumber(detailStart)
  return days.map((day) => {
    const i = dayNumber(day) - first
    return i >= 0 && i < segment.clicks.length ? segment.clicks[i] : null
  })
}

// ── Filas de sucesos ─────────────────────────────────────────────────

export interface PackedEvent { event: SeoTimelineEvent; start: number; end: number; track: number }

export interface TimelineRow {
  lane: SeoTimelineLane
  label: string
  tracks: number
  items: PackedEvent[]
}

export const NOTES_ROW = "Notas del equipo"

/** Un día sin fin dibuja un punto; para apilar cuenta como un par de días de ancho. */
const POINT_SPAN = 2

export function packTracks(events: SeoTimelineEvent[], minGapDays = POINT_SPAN): { items: PackedEvent[]; tracks: number } {
  const sorted = [...events].sort((a, b) => dayNumber(a.date) - dayNumber(b.date))
  const trackEnds: number[] = []
  const items = sorted.map((event) => {
    const start = dayNumber(event.date)
    const end = event.end_date ? dayNumber(event.end_date) : start
    const reach = Math.max(end, start + minGapDays)
    let track = trackEnds.findIndex((until) => until < start)
    if (track === -1) { track = trackEnds.length; trackEnds.push(reach) } else trackEnds[track] = reach
    return { event, start, end, track }
  })
  return { items, tracks: Math.max(1, trackEnds.length) }
}

/**
 * Filas del cronograma en su orden: por fila (`LANES`) y, dentro, por sub-fila
 * (la de los sucesos detectados y «Notas del equipo»). Las vacías no salen.
 */
export function buildRows(events: SeoTimelineEvent[], hidden: Set<SeoTimelineLane> = new Set()): TimelineRow[] {
  const rows: TimelineRow[] = []
  for (const lane of LANES) {
    if (hidden.has(lane.id)) continue
    const mine = events.filter((e) => e.lane === lane.id)
    const labels: string[] = []
    for (const e of mine) {
      const label = e.row ?? NOTES_ROW
      if (!labels.includes(label)) labels.push(label)
    }
    // Las notas, al final de su fila.
    labels.sort((a, b) => Number(a === NOTES_ROW) - Number(b === NOTES_ROW))
    for (const label of labels) {
      const { items, tracks } = packTracks(mine.filter((e) => (e.row ?? NOTES_ROW) === label))
      const single = labels.length === 1
      rows.push({ lane: lane.id, label: single && label === NOTES_ROW ? lane.label : label, tracks, items })
    }
  }
  return rows
}

export function lanesWithEvents(events: SeoTimelineEvent[]): SeoTimelineLane[] {
  return LANES.map((l) => l.id).filter((id) => events.some((e) => e.lane === id))
}

// ── Escalas ──────────────────────────────────────────────────────────

/** Máximo «redondo» para el eje (1, 2, 2,5, 5 × 10ⁿ) y sus marcas. */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1]
  const raw = max / count
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw
  const ticks: number[] = []
  for (let v = 0; v <= max + step * 0.999; v += step) ticks.push(Math.round(v * 100) / 100)
  return ticks
}

/** Marcas del eje X: lunes si caben (≤ 120 días), si no, día 1 de cada mes. */
export function xTicks(start: string, end: string): { day: string; label: string; major: boolean }[] {
  const first = dayNumber(start)
  const last = dayNumber(end)
  const span = last - first + 1
  const out: { day: string; label: string; major: boolean }[] = []
  if (span <= 120) {
    for (let n = mondayOf(first) + (mondayOf(first) < first ? 7 : 0); n <= last; n += 7) {
      const day = dayString(n)
      out.push({ day, label: formatShortDay(day), major: day.endsWith("-01") || n - 7 < first })
    }
    return out
  }
  const date = new Date(first * DAY_MS)
  let cursor = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + (date.getUTCDate() === 1 ? 0 : 1), 1) / DAY_MS
  const step = span > 300 ? 2 : 1
  let i = 0
  while (cursor <= last) {
    const day = dayString(cursor)
    if (i % step === 0) {
      const d = new Date(`${day}T12:00:00`)
      const month = d.toLocaleDateString("es-ES", { month: "short" })
      out.push({ day, label: d.getMonth() === 0 ? `${month} ${d.getFullYear()}` : month, major: d.getMonth() === 0 })
    }
    const next = new Date(cursor * DAY_MS)
    cursor = Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 1) / DAY_MS
    i += 1
  }
  return out
}
