import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Loader2, RefreshCw, Sparkles } from "lucide-react"
import { useAuth } from "@/context/auth-context"
import { CADENCE_LABEL } from "@/lib/report-cadence"
import { previewItemKey, reportPolicyApi, reportPolicyKeys, type CohortGenerateResult, type GenerationPreviewItem, type ReportScope } from "@/lib/report-policy-api"
import { digestsApi } from "@/lib/api"
import type { DigestTone } from "@/lib/types"
import { getErrorMessage } from "@/lib/utils"
import { clearDigestGeneration, isConfirmedFailure, newDigestGenerationKey, persistDigestGeneration, readDigestGenerations, type CohortDigestIntent } from "@/lib/digest-generation-recovery"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Card, CardContent } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"

const reasons: Record<string, string> = {
  eligible: "Pendiente de preparar", client_inactive: "Cliente inactivo", internal_client: "Cliente interno: fuera de los reportes",
  policy_missing: "Falta configurar los reportes y el responsable", policy_disabled: "Ni reporte semanal ni mensual activados",
  responsible_unavailable: "El responsable no está disponible o no puede preparar reportes", local_report: "El reporte mensual es el informe SEO local (pestaña del cliente)", already_exists: "Este período ya tiene un reporte", skipped: "Período saltado: no se entrega",
  policy_changed: "La configuración cambió. Actualiza la selección", permission_changed: "Los permisos cambiaron",
  period_changed: "El período cambió. Actualiza la selección", concurrent_generation: "Otra generación está en curso", generation_failed: "No se pudo generar. Puedes volver a intentarlo tras actualizar",
}
const internalStates: Record<string, string> = { pending: "En cola", sending: "En curso", sent: "Confirmado en Discord", failed: "Fallido", uncertain: "Sin confirmación", cancelled: "Cancelado", expired: "Caducado" }
const statuses = { draft: "Borrador", reviewed: "Revisado", sent: "Marcado como enviado (histórico)" }
const itemKey = (item: GenerationPreviewItem) => [item.client_id, item.policy_revision, item.period_start, item.period_end].join(":")
// Un cliente con las dos cadencias tiene dos filas: se nombra cada una.
const rowName = (item: GenerationPreviewItem) => item.cadence ? `${item.client_name} · ${CADENCE_LABEL[item.cadence]}` : item.client_name
const selectable = (item: GenerationPreviewItem) => item.eligible && item.policy_revision !== null && !!item.period_start && !!item.period_end
function civilDate(value: string) { return new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric" }).format(new Date(`${value}T12:00:00`)) }

export interface DigestExpectedPeriod { start: string; end: string }

export function DigestCohort({ clientId, expectedPeriod }: { clientId?: number; expectedPeriod?: DigestExpectedPeriod } = {}) {
  const { user, isAdmin, hasPermission } = useAuth()
  if (!user || !hasPermission("digests")) return null
  return <Cohort key={`${user.id}:${isAdmin}:${hasPermission("digests", true)}:${clientId ?? "all"}:${expectedPeriod?.start ?? ""}:${expectedPeriod?.end ?? ""}`} clientId={clientId} expectedPeriod={expectedPeriod} userId={user.id} isAdmin={isAdmin} canWrite={hasPermission("digests", true)} canViewClients={hasPermission("clients")} />
}

function Cohort({ userId, isAdmin, canWrite, canViewClients, clientId, expectedPeriod }: { userId: number; isAdmin: boolean; canWrite: boolean; canViewClients: boolean; clientId?: number; expectedPeriod?: DigestExpectedPeriod }) {
  const queryClient = useQueryClient()
  // Un aviso puede ser de un cliente que lleva otra persona.
  const [scope, setScope] = useState<ReportScope>(isAdmin && expectedPeriod ? "team" : "mine")
  const [tone, setTone] = useState<DigestTone>("cercano")
  const [selected, setSelected] = useState<string[]>([])
  const [results, setResults] = useState<(CohortGenerateResult & { name: string })[]>([])
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const [submitError, setSubmitError] = useState("")
  const [discardPending, setDiscardPending] = useState(false)
  const alive = useRef(true)
  const initialRecovery = useRef(readDigestGenerations(userId))
  const [generationStorageFailed] = useState(initialRecovery.current.failed)
  const [pendingCohort, setPendingCohort] = useState<CohortDigestIntent | null>(() =>
    initialRecovery.current.intents.find((intent): intent is CohortDigestIntent => intent.kind === "cohort") ?? null,
  )
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const query = useQuery({ queryKey: [...reportPolicyKeys.preview, userId, scope], queryFn: () => reportPolicyApi.generationPreview(scope) })
  const clientRows = (query.data?.items ?? []).filter(item => !clientId || item.client_id === clientId)
  const rows = clientRows.filter(item => !expectedPeriod || (item.period_start === expectedPeriod.start && item.period_end === expectedPeriod.end))
  const expectedPeriodChanged = !!expectedPeriod && clientRows.length > 0 && rows.length === 0
  const expectedPeriodUnavailable = !!expectedPeriod && clientRows.length === 0
  const chosen = rows.filter(item => selectable(item) && selected.includes(itemKey(item)))
  const resultName = (result: CohortGenerateResult) => {
    const row = clientRows.find(item => previewItemKey(item) === previewItemKey(result)) ?? clientRows.find(item => item.client_id === result.client_id)
    return row ? (previewItemKey(row) === previewItemKey(result) ? rowName(row) : row.client_name) : `Cliente #${result.client_id}`
  }
  const finishCohort = (intent: CohortDigestIntent) => {
    clearDigestGeneration(userId, intent.operation_key)
    setPendingCohort(null)
    queryClient.invalidateQueries({ queryKey: ["digests"] })
    queryClient.invalidateQueries({ queryKey: ["incidents"] })
    queryClient.invalidateQueries({ queryKey: reportPolicyKeys.preview })
    queryClient.invalidateQueries({ queryKey: reportPolicyKeys.external })
  }
  const recovery = useQuery({
    queryKey: ["digest-cohort-recovery", userId, pendingCohort?.operation_key],
    queryFn: () => Promise.allSettled(pendingCohort!.items.map(item => digestsApi.recoverGeneration(item.generation_key))),
    enabled: Boolean(pendingCohort),
    retry: false,
  })
  const recoveredCount = recovery.data?.filter(result => result.status === "fulfilled").length ?? 0
  useEffect(() => {
    if (!pendingCohort || !recovery.data || recoveredCount !== pendingCohort.items.length) return
    setResults(recovery.data.flatMap((result, index) => {
      if (result.status !== "fulfilled") return []
      const { client_id, period_start, period_end } = pendingCohort.items[index]
      const recovered = { client_id, period_start, period_end, outcome: "generated" as const, digest_id: result.value.id }
      return [{ ...recovered, name: resultName(recovered) }]
    }))
    finishCohort(pendingCohort)
    setSubmitError("")
  // A full set of recovered rows confirms the persisted cohort operation.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recovery.dataUpdatedAt])
  const mutation = useMutation({
    retry: false,
    mutationFn: (intent: CohortDigestIntent) => reportPolicyApi.generateCohort({ items: intent.items, tone: intent.tone }),
    onSuccess: (data, intent) => {
      if (!alive.current) return
      setResults(data.results.map(result => ({ ...result, name: resultName(result) })))
      finishCohort(intent)
      setSelected([])
      setSubmitError("")
    },
    onError: (error, intent) => {
      if (!alive.current) return
      if (isConfirmedFailure(error)) {
        clearDigestGeneration(userId, intent.operation_key)
        setPendingCohort(null)
      } else {
        setPendingCohort(intent)
      }
      setNeedsRefresh(true)
      setSubmitError(isConfirmedFailure(error) ? getErrorMessage(error, "No se pudo generar la selección.") : "No se pudo confirmar toda la selección. Conservamos sus claves para comprobarla o reintentarla sin duplicar versiones.")
    },
  })
  const busy = mutation.isPending || query.isFetching
  async function refresh() {
    const next = await query.refetch()
    if (alive.current && !next.isError) { setNeedsRefresh(false); setSubmitError("") }
  }
  function submitChosen() {
    const operation_key = newDigestGenerationKey()
    const intent: CohortDigestIntent = {
      kind: "cohort",
      operation_key,
      tone,
      items: chosen.map(item => ({
        generation_key: newDigestGenerationKey(),
        client_id: item.client_id,
        policy_revision: item.policy_revision!,
        period_start: item.period_start!,
        period_end: item.period_end!,
      })),
    }
    if (!persistDigestGeneration(userId, intent)) {
      setSubmitError("El navegador no pudo guardar las claves de recuperación. No se ha enviado la selección.")
      return
    }
    setPendingCohort(intent)
    setResults([])
    setSubmitError("")
    mutation.mutate(intent)
  }
  return <Card>
    <CardContent className="p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap justify-between gap-3">
        <div><h2 className="font-semibold text-lg">{canWrite ? "Preparar reportes pendientes" : "Reportes pendientes"}</h2><p className="text-sm text-muted-foreground">{canWrite ? "Selecciona los reportes que quieres preparar: reporte mensual (mes anterior) o reporte semanal (última semana cerrada)." : "Consulta el período y el motivo de cada cliente."}</p>{expectedPeriod && <p className="mt-1 text-sm font-medium">Período del aviso: {civilDate(expectedPeriod.start)} — {civilDate(expectedPeriod.end)}</p>}</div>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void refresh()}><RefreshCw className="size-4 mr-2" />{canWrite ? "Actualizar selección" : "Actualizar datos"}</Button>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {isAdmin ? <div className="space-y-1"><Label htmlFor="cohort-scope">Responsabilidad</Label><Select id="cohort-scope" value={scope} disabled={mutation.isPending} onChange={event => { setScope(event.target.value as ReportScope); setSelected([]); setResults([]); setNeedsRefresh(false); setSubmitError("") }}><option value="mine">A mi cargo</option><option value="team">Todo el equipo</option></Select></div> : <p className="text-sm">Clientes a mi cargo</p>}
        {canWrite && <div className="space-y-1"><Label htmlFor="cohort-tone">Tono de los nuevos reportes</Label><Select id="cohort-tone" value={tone} disabled={mutation.isPending} onChange={event => setTone(event.target.value as DigestTone)}><option value="cercano">Cercano</option><option value="formal">Formal</option><option value="equipo">Equipo</option></Select></div>}
      </div>
      {!canWrite && <p className="text-sm text-muted-foreground">Tienes acceso de lectura. Necesitas permiso para preparar reportes.</p>}
      {query.isPending ? <p role="status" className="text-sm flex items-center gap-2"><Loader2 className="size-4 animate-spin" />Consultando los períodos pendientes…</p> : query.isError ? <div role="alert" className="text-sm">No se pudo consultar qué clientes necesitan un reporte. <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void refresh()}>Reintentar consulta</Button></div> : <>
        {expectedPeriodChanged && <div role="alert" className="text-sm rounded-lg border border-amber-500/40 p-3">La política actual usa otro período; no se preparará uno distinto desde este aviso. <Link className="underline" to={`/digests?client_id=${clientId}`}>Ver períodos actuales</Link></div>}
        {expectedPeriodUnavailable && <div role="alert" className="text-sm rounded-lg border border-amber-500/40 p-3">El cliente o su política ya no está disponible para este período. <Link className="underline" to={`/digests?client_id=${clientId}`}>Ver períodos actuales</Link></div>}
        <p className="text-sm text-muted-foreground">A {civilDate(query.data.as_of)}: {rows.filter(item => item.eligible).length} pendientes · {rows.filter(item => !item.eligible).length} fuera de esta selección.{clientId ? " Solo el cliente elegido." : ""}</p>
        {rows.length === 0 && <p className="text-sm">{scope === "mine" ? "No hay clientes a tu cargo en esta selección. Los reportes y el responsable se configuran en la ficha del cliente." : "No hay clientes en esta consulta."}</p>}
        <ul className="divide-y rounded-lg border">
          {rows.map(item => <li key={itemKey(item)} className="p-3 sm:p-4 flex items-start gap-3">
            {canWrite && <input className="mt-1 shrink-0 size-4" type="checkbox" aria-label={`Preparar ${rowName(item)}`} checked={chosen.some(row => itemKey(row) === itemKey(item))} disabled={busy || !!pendingCohort || needsRefresh || !selectable(item) || (chosen.length >= 50 && !selected.includes(itemKey(item)))} onChange={event => setSelected(previous => event.target.checked ? [...previous, itemKey(item)] : previous.filter(key => key !== itemKey(item)))} />}
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><h3 className="font-medium break-words">{item.client_name}</h3><span className="text-xs text-muted-foreground">{item.cadence ? CADENCE_LABEL[item.cadence] : "Sin reportes activos"} · {item.responsible_name || "Sin responsable"}</span></div>
              <p className="text-sm">{item.period_start && item.period_end ? `${civilDate(item.period_start)} — ${civilDate(item.period_end)}` : "Sin período configurado"}</p>
              <p className="text-sm text-muted-foreground">{reasons[item.reason] ?? "No disponible. Actualiza la selección."}</p>
              {item.digest.latest_digest_id && <p className="text-sm"><Link className="text-primary underline underline-offset-2" to={`/digests/${item.digest.latest_digest_id}/edit`}>Ver versión #{item.digest.latest_digest_id}</Link> · {item.digest.version_count} {item.digest.version_count === 1 ? "versión" : "versiones"}{item.digest.latest_status ? ` · ${statuses[item.digest.latest_status]}` : ""}</p>}
              {item.internal_distribution.state && <p className="text-xs text-muted-foreground">Discord interno · {internalStates[item.internal_distribution.state] ?? "Estado no disponible"}{item.internal_distribution.digest_id ? ` · Versión #${item.internal_distribution.digest_id}` : ""}</p>}
              {item.digest.latest_digest_id && <p className="text-xs text-muted-foreground">Entrega al cliente · {item.external_delivery.state === "confirmed" ? `Confirmada manualmente${item.external_delivery.actor_name ? ` por ${item.external_delivery.actor_name}` : ""}${item.external_delivery.digest_id ? ` · Versión #${item.external_delivery.digest_id}` : ""}` : "Sin confirmación registrada"}</p>}
              {item.state === "newer_version_unconfirmed" && <p className="text-sm text-amber-500">La última versión aún no tiene entrega confirmada.</p>}
              {canViewClients && ["policy_missing", "policy_disabled", "responsible_unavailable"].includes(item.reason) && <Link className="inline-block text-sm text-primary underline underline-offset-2" to={`/clients/${item.client_id}?tab=resumenes`}>Ver configuración del cliente</Link>}
            </div>
          </li>)}
        </ul>
      </>}
      {(pendingCohort || generationStorageFailed) && <div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm space-y-2">
        {generationStorageFailed ? <p>No se pudo leer el almacenamiento de recuperación. No prepares una selección desde este navegador.</p> : <>
          <p>Hay una selección sin respuesta confirmada. {recovery.data ? `${recoveredCount} de ${pendingCohort!.items.length} versiones están confirmadas.` : "Estamos comprobando sus versiones."}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={recovery.isFetching || mutation.isPending} onClick={() => void recovery.refetch()}>{recovery.isFetching ? "Comprobando…" : "Comprobar resultado"}</Button>
            {canWrite && <Button size="sm" disabled={recovery.isFetching || mutation.isPending} onClick={() => pendingCohort && mutation.mutate(pendingCohort)}>Reintentar la misma selección</Button>}
            {/* Salida si alguna no llega a generarse: sólo tras comprobar el resultado. */}
            {recovery.data && recoveredCount < (pendingCohort?.items.length ?? 0) && (
              <Button size="sm" variant="ghost" disabled={recovery.isFetching || mutation.isPending} onClick={() => setDiscardPending(true)}>Descartar la selección</Button>
            )}
          </div>
          {recovery.isError && <p>No se pudo comprobar el resultado. Las claves siguen guardadas.</p>}
        </>}
      </div>}
      <ConfirmDialog
        open={discardPending}
        onOpenChange={setDiscardPending}
        title="¿Descartar esta selección?"
        description={`${recoveredCount ? `Las ${recoveredCount} versiones confirmadas ya están en el historial. ` : ""}Las demás no se llegaron a crear: se olvidan y podrás prepararlas de nuevo.`}
        confirmLabel="Descartar"
        onConfirm={() => {
          if (pendingCohort) finishCohort(pendingCohort)
          setDiscardPending(false)
        }}
      />
      {submitError && <p role="alert" className="text-sm">{submitError}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {canWrite && <p className="text-sm text-muted-foreground">{chosen.length} seleccionados · Máximo 50. Preparar no envía nada al cliente ni a Discord.</p>}
        {canWrite && <Button disabled={!chosen.length || busy || !!pendingCohort || query.isError || needsRefresh || generationStorageFailed} onClick={submitChosen}>{mutation.isPending ? <Loader2 className="size-4 mr-2 animate-spin" /> : <Sparkles className="size-4 mr-2" />}{mutation.isPending ? "Preparando…" : `Preparar selección (${chosen.length})`}</Button>}
      </div>
      {results.length > 0 && <section className="rounded-lg bg-muted p-3 space-y-2" aria-label="Resultado de la preparación" aria-live="polite"><h3 className="font-medium">Resultado de la selección</h3><ul className="space-y-2">{results.map(result => <li key={previewItemKey(result)} className="text-sm break-words"><strong>{result.name}</strong> · {result.outcome === "generated" ? "Generado" : result.outcome === "skipped" ? "Omitido" : "Fallido"}{result.reason ? ` · ${reasons[result.reason] ?? "Actualiza para comprobar el estado"}` : ""}{result.digest_id && <> · <Link className="text-primary underline underline-offset-2" to={`/digests/${result.digest_id}/edit`}>Abrir versión #{result.digest_id}</Link></>}</li>)}</ul></section>}
    </CardContent>
  </Card>
}
