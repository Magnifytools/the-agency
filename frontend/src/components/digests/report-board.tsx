import { useEffect, useRef, useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Loader2, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { useAuth } from "@/context/auth-context"
import { CADENCES, CADENCE_LABEL, reportsHref, type ReportCadence } from "@/lib/report-cadence"
import { reportPolicyApi, reportPolicyKeys, type GenerationPreviewItem } from "@/lib/report-policy-api"
import { clearDigestGeneration, isConfirmedFailure, newDigestGenerationKey, persistDigestGeneration, type CohortDigestIntent } from "@/lib/digest-generation-recovery"
import { getAgencyTimezone, parseApiInstant } from "@/lib/dates"
import { localReportHref } from "@/lib/local-report"
import { cn, getErrorMessage } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

// Reportes por cliente: una fila por cliente externo activo y una columna por
// reporte (semanal = última semana cerrada, mensual = mes anterior), con lo que
// toca ahora. "Entregado" es una entrega externa confirmada en alguna versión del
// periodo, la misma regla que la incidencia report_unsent; DigestStatus "sent" es
// una etiqueta histórica sin evidencia y no cuenta. En un cliente con informe SEO
// local, ese informe hace de mensual (se abre en su pestaña). Un periodo saltado
// (vacaciones, ya no se hace) está resuelto: no se espera nada de él.
type CellState = "missing" | "blocked" | "prepared" | "delivered" | "skipped"
const ORDER: CellState[] = ["missing", "blocked", "prepared", "delivered", "skipped"]
const LABELS: Record<CellState, { text: string; variant: "destructive" | "warning" | "secondary" | "success" }> = {
  missing: { text: "Pendiente de generar", variant: "destructive" },
  blocked: { text: "Sin responsable disponible", variant: "destructive" },
  prepared: { text: "Borrador sin entregar", variant: "warning" },
  delivered: { text: "Entregado", variant: "success" },
  skipped: { text: "Saltado", variant: "secondary" },
}
const SKIP_PRESETS = ["Vacaciones", "Este periodo no se hace"]
const SKIP_REASONS: Record<string, string> = {
  already_exists: "Ya existe una versión de este periodo. Abre la lista actualizada.",
  policy_changed: "La configuración del cliente cambió. Vuelve a intentarlo.",
  period_changed: "El período cambió. Vuelve a intentarlo.",
  concurrent_generation: "Otra persona lo está preparando ahora.",
  permission_changed: "Ya no tienes permiso para preparar este reporte.",
}

function cellState(item: GenerationPreviewItem): CellState {
  if (item.skip) return "skipped"
  if (item.local_report && item.reason !== "responsible_unavailable") {
    return item.local_report.delivered_at ? "delivered" : item.local_report.report_id ? "prepared" : "missing"
  }
  if (item.external_delivery.state === "confirmed") return "delivered"
  if (item.digest.latest_digest_id) return "prepared"
  if (item.reason === "responsible_unavailable") return "blocked"
  return "missing"
}

function periodLabel(item: GenerationPreviewItem) {
  if (!item.period_start || !item.period_end) return ""
  const day = (value: string) => new Date(`${value}T12:00:00Z`)
  if (item.cadence === "monthly") return new Intl.DateTimeFormat("es-ES", { month: "long", year: "numeric", timeZone: "UTC" }).format(day(item.period_start))
  const short = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", timeZone: "UTC" })
  return `${short.format(day(item.period_start))} – ${short.format(day(item.period_end))}`
}
const reportName = (item: GenerationPreviewItem) => `${item.cadence ? CADENCE_LABEL[item.cadence].toLowerCase() : "reporte"} de ${item.client_name}`
const confirmedAt = (value: string) => parseApiInstant(value).toLocaleDateString("es-ES", { timeZone: getAgencyTimezone(), day: "numeric", month: "short" })

interface BoardProps { clientId?: number; cadence?: ReportCadence }

/** Sin `clientId`, todos los clientes; con `cadence`, sólo esa columna. */
export function ReportBoard({ clientId, cadence }: BoardProps) {
  const { user, isAdmin, hasPermission } = useAuth()
  if (!user || !hasPermission("digests")) return null
  return <Board clientId={clientId} cadence={cadence} userId={user.id} isAdmin={isAdmin} canWrite={hasPermission("digests", true)} canViewClients={hasPermission("clients")} />
}

interface ClientRow { id: number; name: string; responsible: string | null; cells: Partial<Record<ReportCadence, GenerationPreviewItem>> }

/** Las filas del servidor (una por cliente y cadencia) agrupadas por cliente. */
function clientRows(items: GenerationPreviewItem[], columns: ReportCadence[]): ClientRow[] {
  const rows = new Map<number, ClientRow>()
  for (const item of items) {
    if (item.reason === "client_inactive" || item.reason === "internal_client") continue
    const row = rows.get(item.client_id) ?? { id: item.client_id, name: item.client_name, responsible: null, cells: {} }
    row.responsible ??= item.responsible_name
    if (item.cadence) row.cells[item.cadence] = item
    rows.set(item.client_id, row)
  }
  // Primero quien tiene algo sin hacer; sin ningún reporte activado, al final.
  const urgency = (row: ClientRow) => Math.min(...columns.map(column => row.cells[column] ? ORDER.indexOf(cellState(row.cells[column])) : ORDER.length))
  return [...rows.values()].sort((a, b) => urgency(a) - urgency(b) || a.name.localeCompare(b.name, "es"))
}

function Board({ clientId, cadence, userId, isAdmin, canWrite, canViewClients }: BoardProps & { userId: number; isAdmin: boolean; canWrite: boolean; canViewClients: boolean }) {
  const columns = cadence ? [cadence] : CADENCES
  const scope = isAdmin ? "team" : "mine"
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const [error, setError] = useState("")
  const [skipping, setSkipping] = useState<GenerationPreviewItem | null>(null)
  const [skipReason, setSkipReason] = useState("")
  const query = useQuery({ queryKey: [...reportPolicyKeys.preview, userId, scope], queryFn: () => reportPolicyApi.generationPreview(scope) })
  const all = clientRows((query.data?.items ?? []).filter(item => !clientId || item.client_id === clientId), columns)
  // Quien no lleva ningún reporte no ocupa una fila: se nombra al final.
  const rows = clientId ? all : all.filter(row => row.cells.weekly || row.cells.monthly)
  const without = all.filter(row => !rows.includes(row))

  const generate = useMutation({
    retry: false,
    // Persisted like a cohort, so an unconfirmed answer is recovered by the
    // cohort panel after a reload instead of creating a duplicate version.
    mutationFn: (intent: CohortDigestIntent) => reportPolicyApi.generateCohort({ items: intent.items, tone: intent.tone }),
    onSuccess: (data, intent) => {
      clearDigestGeneration(userId, intent.operation_key)
      queryClient.invalidateQueries({ queryKey: reportPolicyKeys.preview })
      queryClient.invalidateQueries({ queryKey: ["digests"] })
      queryClient.invalidateQueries({ queryKey: ["incidents"] })
      if (!alive.current) return
      const result = data.results[0]
      if (result?.outcome === "generated" && result.digest_id) navigate(`/digests/${result.digest_id}/edit`)
      else setError(SKIP_REASONS[result?.reason ?? ""] ?? "No se pudo preparar el reporte. Vuelve a intentarlo.")
    },
    onError: (failure, intent) => {
      if (isConfirmedFailure(failure)) clearDigestGeneration(userId, intent.operation_key)
      if (!alive.current) return
      setError(isConfirmedFailure(failure) ? getErrorMessage(failure, "No se pudo preparar el reporte.") : "No se pudo confirmar si se preparó. Recarga la página para comprobarlo sin duplicar versiones.")
    },
  })
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: reportPolicyKeys.preview })
    queryClient.invalidateQueries({ queryKey: ["incidents"] })
    queryClient.invalidateQueries({ queryKey: ["clients"] })
  }
  const unskip = useMutation({
    mutationFn: (skipId: number) => reportPolicyApi.unskipPeriod(skipId),
    onSuccess: () => toast.success("Vuelve a estar pendiente"),
    onError: (failure) => toast.error(getErrorMessage(failure, "No se pudo volver a pendiente")),
    onSettled: refresh,
  })
  const skip = useMutation({
    mutationFn: ({ item, reason }: { item: GenerationPreviewItem; reason: string }) => reportPolicyApi.skipPeriod({
      client_id: item.client_id, period_start: item.period_start!, period_end: item.period_end!, reason,
    }),
    onSuccess: (saved, { item }) => {
      setSkipping(null)
      toast.success(`${item.client_name}: ${periodLabel(item)} saltado`, {
        action: { label: "Deshacer", onClick: () => unskip.mutate(saved.id) },
      })
    },
    onError: (failure) => toast.error(getErrorMessage(failure, "No se pudo saltar el periodo")),
    onSettled: refresh,
  })
  const openSkip = (item: GenerationPreviewItem) => { setSkipReason(""); setSkipping(item) }

  function prepare(item: GenerationPreviewItem) {
    const intent: CohortDigestIntent = {
      kind: "cohort",
      operation_key: newDigestGenerationKey(),
      tone: "cercano",
      items: [{ generation_key: newDigestGenerationKey(), client_id: item.client_id, policy_revision: item.policy_revision!, period_start: item.period_start!, period_end: item.period_end! }],
    }
    if (!persistDigestGeneration(userId, intent)) {
      setError("El navegador no pudo guardar la clave de recuperación. No se ha preparado nada.")
      return
    }
    setError("")
    generate.mutate(intent)
  }

  const isGenerating = (item: GenerationPreviewItem) => generate.isPending
    && generate.variables?.items[0].client_id === item.client_id && generate.variables?.items[0].period_start === item.period_start

  function cell(row: ClientRow, column: ReportCadence) {
    const item = row.cells[column]
    if (!item) return <p className="text-sm text-muted-foreground">
      No activado{isAdmin && canViewClients && <> · <Link className="text-primary underline underline-offset-2" to={`/clients/${row.id}?tab=resumenes`} aria-label={`Activar el ${CADENCE_LABEL[column].toLowerCase()} de ${row.name}`}>Activar</Link></>}
    </p>
    const state = cellState(item)
    return <div className="space-y-2" data-state={state}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={LABELS[state].variant}>{LABELS[state].text}</Badge>
        <span className="text-xs text-muted-foreground">{item.local_report ? "Informe SEO local · " : ""}{periodLabel(item)}</span>
      </div>
      <CellDetail item={item} state={state} />
      <div className="flex flex-wrap items-center gap-2">
        {item.local_report && state !== "blocked" && canViewClients && <Link className="text-sm text-primary underline underline-offset-2" to={item.local_report.report_id ? localReportHref(item.client_id, item.local_report.report_id) : `/clients/${item.client_id}?tab=informe_local`} aria-label={`${state === "missing" ? "Preparar" : "Abrir"} informe SEO local de ${item.client_name}`}>{state === "missing" ? "Preparar" : "Abrir"}</Link>}
        {!item.local_report && (state === "prepared" || state === "delivered") && item.digest.latest_digest_id && <Link className="text-sm text-primary underline underline-offset-2" to={`/digests/${item.digest.latest_digest_id}/edit`} aria-label={`Abrir ${reportName(item)}`}>Abrir</Link>}
        {state === "missing" && !item.local_report && canWrite && item.eligible && <Button size="sm" disabled={generate.isPending} onClick={() => prepare(item)} aria-label={`Generar ${reportName(item)}`}>
          {isGenerating(item) ? <Loader2 className="size-4 mr-2 animate-spin" /> : <Sparkles className="size-4 mr-2" />}Generar
        </Button>}
        {state === "blocked" && canViewClients && <Link className="text-sm text-primary underline underline-offset-2" to={`/clients/${item.client_id}?tab=resumenes`} aria-label={`Configurar los reportes de ${item.client_name}`}>Configurar</Link>}
        {(state === "missing" || state === "prepared") && canWrite && item.period_start && item.period_end && <Button size="sm" variant="ghost" disabled={skip.isPending} onClick={() => openSkip(item)} aria-label={`Saltar ${periodLabel(item)} de ${item.client_name}`}>Saltar</Button>}
        {state === "skipped" && canWrite && item.skip && <Button size="sm" variant="outline" disabled={unskip.isPending} onClick={() => unskip.mutate(item.skip!.id)} aria-label={`Volver a pendiente ${periodLabel(item)} de ${item.client_name}`}>Volver a pendiente</Button>}
      </div>
    </div>
  }

  function count(column: ReportCadence) {
    const items = rows.flatMap(row => row.cells[column] ?? [])
    if (!items.length) return "ningún cliente lo tiene activado"
    const of = (...states: CellState[]) => items.filter(item => states.includes(cellState(item))).length
    return <><span className="mono">{of("delivered")} de {items.length}</span> entregados · {of("missing", "blocked")} sin preparar · {of("prepared")} sin entregar{of("skipped") > 0 && ` · ${of("skipped")} saltados`}</>
  }
  const columnPeriod = (column: ReportCadence) => {
    const item = rows.map(row => row.cells[column]).find(Boolean)
    return item ? periodLabel(item) : ""
  }
  const grid = clientId ? (columns.length === 1 ? "" : "md:grid-cols-2") : columns.length === 1 ? "md:grid-cols-[minmax(10rem,1fr)_minmax(0,2.5fr)]" : "md:grid-cols-[minmax(9rem,1fr)_minmax(0,1.4fr)_minmax(0,1.4fr)]"

  return <Card>
    <CardContent className="p-4 sm:p-6 space-y-4">
      <div>
        <h2 className="font-semibold text-lg">{clientId && rows[0] ? rows[0].name : "Lo que toca ahora"}</h2>
        {clientId && rows[0] && <p className="text-sm">
          {rows[0].responsible ? `Lo lleva ${rows[0].responsible}` : "Sin responsable"}{canViewClients && <> · <Link className="text-primary underline underline-offset-2" to={`/clients/${clientId}?tab=resumenes`}>Cambiar qué reportes lleva y quién</Link></>}
        </p>}
        <p className="text-sm text-muted-foreground">
          {isAdmin ? "" : "Clientes a tu cargo. "}Cuenta como entregado cuando alguien lo marca como entregado al cliente. Si un periodo no se va a entregar (vacaciones, ya no se hace), sáltalo: deja de avisar.
        </p>
      </div>
      {query.isPending ? <p role="status" className="text-sm flex items-center gap-2"><Loader2 className="size-4 animate-spin" />Consultando qué reportes tocan…</p>
        : query.isError ? <div role="alert" className="text-sm">No se pudo consultar qué reportes tocan. <Button size="sm" variant="outline" onClick={() => void query.refetch()}>Reintentar</Button></div>
        : rows.length === 0 ? <p className="text-sm">{clientId
            ? isAdmin ? "De este cliente no se espera ningún reporte: es interno o ya no está activo." : "Los reportes de este cliente los lleva otra persona. Debajo tienes los que puedes consultar."
            : isAdmin ? "Ningún cliente tiene activado el reporte semanal ni el mensual." : "No llevas los reportes de ningún cliente."}</p>
        : <>
          {!clientId && <ul className="space-y-0.5 text-sm" aria-label="Recuento de reportes">
            {columns.map(column => <li key={column}><strong className="font-medium">{CADENCE_LABEL[column]}</strong>{columnPeriod(column) && ` · ${columnPeriod(column)}`}: {count(column)}</li>)}
          </ul>}
          <div className="rounded-lg border">
            <div aria-hidden="true" className={cn("hidden gap-4 border-b px-3 py-2 text-xs font-medium text-muted-foreground md:grid", grid)}>
              {!clientId && <span>Cliente</span>}{columns.map(column => <span key={column}>{CADENCE_LABEL[column]}</span>)}
            </div>
            <ul className="divide-y" aria-label="Reportes por cliente">
              {rows.map(row => <li key={row.id} className={cn("grid gap-3 p-3 md:gap-4", grid)}>
                {!clientId && <div className="min-w-0">
                  <Link className="font-medium break-words rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand" to={reportsHref(row.id, cadence)}>{row.name}</Link>
                  <p className="text-xs text-muted-foreground">{row.responsible || "Sin responsable"}</p>
                </div>}
                {columns.map(column => <section key={column} className="min-w-0" aria-label={`${CADENCE_LABEL[column]} de ${row.name}`}>
                  <p className="mb-1 text-xs font-medium text-muted-foreground md:hidden">{CADENCE_LABEL[column]}</p>
                  {cell(row, column)}
                </section>)}
              </li>)}
            </ul>
          </div>
        </>}
      {without.length > 0 && <p className="text-sm text-muted-foreground">
        Sin reportes activados: {without.map((row, index) => <span key={row.id}>{index > 0 && ", "}{canViewClients
          ? <Link className="underline underline-offset-2 hover:text-foreground" to={`/clients/${row.id}?tab=resumenes`}>{row.name}</Link> : row.name}</span>)}.
      </p>}
      {error && <p role="alert" className="text-sm">{error}</p>}
      <Dialog open={skipping !== null} onOpenChange={(open) => { if (!open) setSkipping(null) }}>
        <DialogHeader><DialogTitle>{skipping ? `Saltar ${periodLabel(skipping)} de ${skipping.client_name}` : "Saltar periodo"}</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault()
          if (skipping && skipReason.trim()) skip.mutate({ item: skipping, reason: skipReason.trim() })
        }}>
          <p className="text-sm text-muted-foreground">Deja de estar pendiente: no avisa, no cuenta como sin entregar y no empeora el estado del cliente. Se puede volver a pendiente.</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Motivos frecuentes">
            {SKIP_PRESETS.map((preset) => <Button key={preset} type="button" size="sm" variant={skipReason === preset ? "secondary" : "outline"} onClick={() => setSkipReason(preset)}>{preset}</Button>)}
          </div>
          <div className="space-y-1">
            <Label htmlFor="skip-reason">Motivo</Label>
            <Input id="skip-reason" value={skipReason} maxLength={300} onChange={(event) => setSkipReason(event.target.value)} placeholder="Por qué no se entrega este periodo" />
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setSkipping(null)}>Cancelar</Button>
            <Button type="submit" disabled={!skipReason.trim() || skip.isPending}>{skip.isPending ? "Saltando…" : "Saltar periodo"}</Button>
          </div>
        </form>
      </Dialog>
    </CardContent>
  </Card>
}

function CellDetail({ item, state }: { item: GenerationPreviewItem; state: CellState }) {
  const by = (name: string | null, at: string | null) => `${name ? ` por ${name}` : ""}${at ? ` el ${confirmedAt(at)}` : ""}`
  let text = ""
  if (state === "delivered") {
    const [name, at] = item.local_report
      ? [item.local_report.delivered_by_name, item.local_report.delivered_at]
      : [item.external_delivery.actor_name, item.external_delivery.confirmed_at]
    text = `Entregado${by(name, at)}${!item.local_report && item.state === "newer_version_unconfirmed" ? " · Hay una versión posterior sin confirmar" : ""}`
  } else if (state === "prepared") {
    text = item.local_report ? "Ábrelo, genéralo y márcalo como entregado"
      : `Ábrelo, revísalo y márcalo como entregado${item.digest.latest_status === "sent" ? " (marcado como enviado en el sistema antiguo)" : ""}`
  } else if (state === "skipped" && item.skip) {
    text = `Saltado${by(item.skip.skipped_by_name, item.skip.skipped_at)}: ${item.skip.reason}`
  }
  return text ? <p className="text-xs text-muted-foreground break-words">{text}</p> : null
}
