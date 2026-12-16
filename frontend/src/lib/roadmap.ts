// Hoja de ruta: iniciativas (inicio-fin) e hitos (un día) de los proyectos.
// Paleta y reparto de tareas gemelos de `backend/services/project_roadmap.py`.
import type { PhaseColor, PhaseStatus } from "@/lib/types"
import { addCivilDays, civilDayDifference, parseCivilDate } from "@/lib/dates"

export const PHASE_COLORS: { value: PhaseColor; label: string; hex: string }[] = [
  { value: "blue", label: "Azul", hex: "#3B82F6" },
  { value: "teal", label: "Turquesa", hex: "#14B8A6" },
  { value: "green", label: "Verde", hex: "#22C55E" },
  { value: "amber", label: "Ámbar", hex: "#F59E0B" },
  { value: "orange", label: "Naranja", hex: "#F97316" },
  { value: "red", label: "Rojo", hex: "#EF4444" },
  { value: "pink", label: "Rosa", hex: "#EC4899" },
  { value: "purple", label: "Morado", hex: "#A855F7" },
  { value: "slate", label: "Gris", hex: "#64748B" },
]

const STATUS_HEX: Record<PhaseStatus, string> = {
  pending: "#94A3B8",
  in_progress: "#3B82F6",
  completed: "#22C55E",
}

/** Color de la fase: el elegido o, sin elegir, el de su estado. */
export function phaseHex(color: string | null | undefined, status: string = "pending"): string {
  return PHASE_COLORS.find((c) => c.value === color)?.hex ?? STATUS_HEX[status as PhaseStatus] ?? STATUS_HEX.pending
}

/** Lunes a viernes entre `start` y `end` (AAAA-MM-DD, ambos incluidos). Sin festivos: el servidor los salta. */
export function workingDays(start: string, end: string): string[] {
  const days: string[] = []
  for (let day = start; day <= end; day = addCivilDays(day, 1)) {
    const weekday = parseCivilDate(day).getDay()
    if (weekday !== 0 && weekday !== 6) days.push(day)
  }
  return days
}

/** `count` días repartidos de forma uniforme por `days`: la primera, el primer día. */
export function spreadDays(days: string[], count: number): string[] {
  if (count <= 0 || days.length === 0) return []
  return Array.from({ length: count }, (_, i) => days[Math.floor((i * days.length) / count)])
}

/** Días en que caerían las tareas al repartirlas (desde hoy, nunca en el pasado). */
export function previewSpread(start: string | null, end: string | null, count: number, today: string): string[] {
  if (!end || count <= 0) return []
  const from = start && start > today ? start : today
  if (end < from) return []
  return spreadDays(workingDays(from, end), count)
}

export const DURATION_PRESETS: { label: string; days: number }[] = [
  { label: "1 semana", days: 4 },
  { label: "2 semanas", days: 11 },
  { label: "1 mes", days: 27 },
  { label: "3 meses", days: 89 },
]

/** Lugar de una iniciativa en una semana de 5 columnas (lunes = 0). null si no la toca. */
export function weekSpan(start: string, end: string, monday: string): { col: number; span: number; before: boolean; after: boolean } | null {
  const friday = addCivilDays(monday, 4)
  if (end < monday || start > friday) return null
  const from = start < monday ? monday : start
  const to = end > friday ? friday : end
  const col = Math.max(0, Math.min(4, civilDayDifference(monday, from)))
  const last = Math.max(0, Math.min(4, civilDayDifference(monday, to)))
  // Empieza o acaba en fin de semana: se ajusta a la semana laborable.
  return { col, span: Math.max(1, last - col + 1), before: start < monday, after: end > friday }
}

/** "lun 4 mar" */
export function shortDay(value: string) {
  return parseCivilDate(value).toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short" })
}
