import { addCivilDays, parseCivilDate } from "@/lib/dates"

// Los dos reportes que recibe un cliente. Cuál es sale de su periodo (semana de
// lunes a domingo o mes natural): lo dice el servidor en `Digest.cadence`.
export type ReportCadence = "weekly" | "monthly"
export const CADENCES: ReportCadence[] = ["weekly", "monthly"]
export const CADENCE_LABEL: Record<ReportCadence, string> = {
  weekly: "Reporte semanal",
  monthly: "Reporte mensual",
}
/** Un periodo a medida no es ni semanal ni mensual. */
export const reportLabel = (cadence?: ReportCadence | null) => cadence ? CADENCE_LABEL[cadence] : "Reporte"

// `tipo` en la URL de /digests.
const TIPO: Record<ReportCadence, string> = { weekly: "semanal", monthly: "mensual" }
export const cadenceParam = (cadence: ReportCadence) => TIPO[cadence]
export const cadenceFromParam = (value: string | null) => CADENCES.find((cadence) => TIPO[cadence] === value)
export function reportsHref(clientId?: number, cadence?: ReportCadence) {
  const params = new URLSearchParams()
  if (clientId) params.set("client_id", String(clientId))
  if (cadence) params.set("tipo", TIPO[cadence])
  const query = params.toString()
  return query ? `/digests?${query}` : "/digests"
}

/** Última semana lunes-domingo o último mes natural cerrados (gemelo de `digest_periods`). */
export function lastClosedPeriod(cadence: ReportCadence, today: string) {
  if (cadence === "monthly") {
    const end = addCivilDays(`${today.slice(0, 8)}01`, -1)
    return { start: `${end.slice(0, 8)}01`, end }
  }
  const weekday = (parseCivilDate(today).getDay() + 6) % 7
  return { start: addCivilDays(today, -weekday - 7), end: addCivilDays(today, -weekday - 1) }
}
