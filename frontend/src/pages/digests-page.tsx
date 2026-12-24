import { useEffect, useRef, useState } from "react"
import DOMPurify from "dompurify"
import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { format } from "date-fns"
import { es } from "date-fns/locale"
import { ArrowLeft, FileText, Sparkles, Send, Eye, Copy, Pencil, Loader2, MessageCircle, Trash2, ClipboardCopy, FileDown } from "lucide-react"
import { DeliveryReceipts, deliveryToast } from "@/components/delivery-receipts"
import { useAuth } from "@/context/auth-context"
import { DigestCohort } from "@/components/digests/digest-cohort"
import { ActionMenu } from "@/components/ui/action-menu"
import { ReportBoard } from "@/components/digests/report-board"
import { LocalReportHistory } from "@/components/digests/local-report-history"
import { CADENCES, cadenceFromParam, cadenceParam, lastClosedPeriod, reportLabel, type ReportCadence } from "@/lib/report-cadence"
import { useBusinessDate } from "@/hooks/use-business-date"
import { formatCivilDate } from "@/lib/dates"
import { reportPolicyApi, reportPolicyKeys } from "@/lib/report-policy-api"
import { digestsApi, clientsApi, discordApi } from "@/lib/api"
import type { Digest, DigestStatus, DigestTone } from "@/lib/types"
import { clearDigestGeneration, httpStatus as httpStatusOf, isConfirmedFailure, newDigestGenerationKey, persistDigestGeneration, readDigestGenerations, type IndividualDigestIntent } from "@/lib/digest-generation-recovery"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { downloadPdfWithToast } from "@/components/digests/download-pdf-button"
import { Input } from "@/components/ui/input"
import { Card, CardContent } from "@/components/ui/card"
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table"
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { toast } from "sonner"
import { cn, getErrorMessage } from "@/lib/utils"
import { Link, useNavigate, useSearchParams } from "react-router-dom"

const toneLabels: Record<DigestTone, string> = {
  formal: "Formal",
  cercano: "Cercano",
  equipo: "Equipo",
}
const statusLabels: Record<DigestStatus, string> = {
  draft: "Borrador",
  reviewed: "Revisado",
  sent: "Marcado como enviado",
}

const periodText = (start: string, end: string) => `Del ${formatCivilDate(start, { day: "numeric", month: "long" })} al ${formatCivilDate(end, { day: "numeric", month: "long", year: "numeric" })}`

function validPeriodDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T12:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export default function DigestsPage() {
  const { user, hasPermission } = useAuth()
  const [searchParams] = useSearchParams()
  if (!user || !hasPermission("digests")) return null
  const linkedPeriodStart = searchParams.get("period_start") || ""
  const linkedPeriodEnd = searchParams.get("period_end") || ""
  return <DigestList key={`${user.id}:${hasPermission("digests", true)}:${linkedPeriodStart}:${linkedPeriodEnd}`} />
}

function DigestList() {
  const { user, isAdmin, hasPermission } = useAuth()
  const userId = user!.id
  const canWrite = hasPermission("digests", true)
  const canViewClients = hasPermission("clients")
  const active = useRef(true)
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])
  const previewRequest = useRef({ id: 0, epoch: 0 })
  const discordRequest = useRef({ id: 0, epoch: 0 })
  const copyEpoch = useRef(0)
  const [previewReady, setPreviewReady] = useState(false)
  const [previewError, setPreviewError] = useState("")
  const [discordReady, setDiscordReady] = useState(false)
  const [discordError, setDiscordError] = useState("")
  const isLivePreview = (request: { id: number; epoch: number }, ref: typeof previewRequest) => active.current && request.id === ref.current.id && request.epoch === ref.current.epoch
  const [searchParams, setSearchParams] = useSearchParams()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [generateOpen, setGenerateOpen] = useState(false)
  const [selectedClientId, setSelectedClientId] = useState<number | "">("")
  const [selectedTone, setSelectedTone] = useState<DigestTone>("cercano")
  const [genKind, setGenKind] = useState<ReportCadence | "custom">("weekly")
  const [genPeriodStart, setGenPeriodStart] = useState("")
  const [genPeriodEnd, setGenPeriodEnd] = useState("")
  const [filterStatus, setFilterStatus] = useState<DigestStatus | "">("")
  const filterClientId = Number(searchParams.get("client_id"))
  const filterClient: number | "" = Number.isInteger(filterClientId) && filterClientId > 0 ? filterClientId : ""
  const setFilterClient = (value: number | "") => {
    const next = new URLSearchParams(searchParams)
    if (value) next.set("client_id", String(value))
    else next.delete("client_id")
    // El periodo de un aviso es de un cliente concreto.
    next.delete("period_start")
    next.delete("period_end")
    setSearchParams(next, { replace: true })
  }
  // Semanal o mensual: vale para lo que toca ahora y para el historial.
  const cadence = cadenceFromParam(searchParams.get("tipo"))
  const setCadence = (value?: ReportCadence) => {
    const next = new URLSearchParams(searchParams)
    if (value) next.set("tipo", cadenceParam(value))
    else next.delete("tipo")
    setSearchParams(next, { replace: true })
  }
  const today = useBusinessDate()
  const linkedPeriodStart = searchParams.get("period_start") || ""
  const linkedPeriodEnd = searchParams.get("period_end") || ""
  const linkedPeriodIsValid = validPeriodDate(linkedPeriodStart) && validPeriodDate(linkedPeriodEnd) && linkedPeriodStart <= linkedPeriodEnd
  const [filterPeriodFrom, setFilterPeriodFrom] = useState(() => validPeriodDate(linkedPeriodStart) && (linkedPeriodStart <= linkedPeriodEnd || !linkedPeriodEnd) ? linkedPeriodStart : "")
  const [filterPeriodTo, setFilterPeriodTo] = useState(() => validPeriodDate(linkedPeriodEnd) && (linkedPeriodStart <= linkedPeriodEnd || !linkedPeriodStart) ? linkedPeriodEnd : "")
  const expectedPeriod = filterClient && linkedPeriodIsValid
    ? { start: linkedPeriodStart, end: linkedPeriodEnd }
    : undefined
  const [previewDigest, setPreviewDigest] = useState<Digest | null>(null)
  const [previewFormat, setPreviewFormat] = useState<"slack" | "email">("slack")
  const [previewContent, setPreviewContent] = useState("")
  // Discord preview/edit state (internal only)
  const [discordPreviewDigest, setDiscordPreviewDigest] = useState<Digest | null>(null)
  const [discordPreviewContent, setDiscordPreviewContent] = useState("")
  const [discordIsEditing, setDiscordIsEditing] = useState(false)
  const [digestToDelete, setDigestToDelete] = useState<Digest | null>(null)
  const [digestToDeliver, setDigestToDeliver] = useState<Digest | null>(null)
  const [discardPending, setDiscardPending] = useState(false)
  const initialRecovery = useRef(readDigestGenerations(userId))
  const hasPendingCohort = initialRecovery.current.intents.some((intent) => intent.kind === "cohort")
  const [generationStorageFailed] = useState(initialRecovery.current.failed)
  const [pendingIndividual, setPendingIndividual] = useState<IndividualDigestIntent | null>(() =>
    initialRecovery.current.intents.find((intent): intent is IndividualDigestIntent => intent.kind === "individual") ?? null,
  )

  const { data: digestPages, isLoading, isError, refetch, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = useInfiniteQuery({
    queryKey: ["digests", user?.id, filterStatus, filterClient, cadence, filterPeriodFrom, filterPeriodTo],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => digestsApi.list({
      limit: 20,
      offset: pageParam,
      status: filterStatus || undefined,
      cadence,
      client_id: filterClient || undefined,
      period_from: filterPeriodFrom || undefined,
      period_to: filterPeriodTo || undefined,
    }),
    getNextPageParam: (lastPage, pages) => lastPage.length === 20 ? pages.length * 20 : undefined,
  })
  const digests = Array.from(new Map((digestPages?.pages.flat() ?? []).map(digest => [digest.id, digest])).values())

  const { data: clients = [] } = useQuery({
    queryKey: ["clients-all", user?.id],
    enabled: canViewClients,
    queryFn: () => clientsApi.listAll(),
  })

  const selectedPolicy = useQuery({
    queryKey: [...reportPolicyKeys.all, userId, selectedClientId],
    queryFn: () => reportPolicyApi.getPolicy(Number(selectedClientId)),
    enabled: generateOpen && !isAdmin && Boolean(selectedClientId) && !pendingIndividual,
    retry: false,
  })
  const canGenerateForSelectedClient = isAdmin || Boolean(
    selectedPolicy.data?.configured &&
    selectedPolicy.data.responsible_user_id === userId &&
    selectedPolicy.data.responsible_can_prepare === true,
  )

  const finishIndividualGeneration = (intent: IndividualDigestIntent) => {
    clearDigestGeneration(userId, intent.operation_key)
    setPendingIndividual(null)
    queryClient.invalidateQueries({ queryKey: reportPolicyKeys.preview })
    queryClient.invalidateQueries({ queryKey: reportPolicyKeys.external })
    queryClient.invalidateQueries({ queryKey: ["digests"] })
    queryClient.invalidateQueries({ queryKey: ["incidents"] })
  }

  const recoveryQuery = useQuery({
    queryKey: ["digest-generation-recovery", userId, pendingIndividual?.generation_key],
    queryFn: () => digestsApi.recoverGeneration(pendingIndividual!.generation_key),
    enabled: Boolean(pendingIndividual),
    retry: false,
  })

  useEffect(() => {
    if (!pendingIndividual || !recoveryQuery.data) return
    finishIndividualGeneration(pendingIndividual)
    setGenerateOpen(false)
    toast.success(`Reporte recuperado como versión #${recoveryQuery.data.id}.`)
  // A successful recovery is terminal for this persisted key.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recoveryQuery.dataUpdatedAt])

  const generateMutation = useMutation({
    mutationFn: (intent: IndividualDigestIntent) => digestsApi.generate({
      generation_key: intent.generation_key,
      client_id: intent.client_id,
      tone: intent.tone,
      period_start: intent.period_start,
      period_end: intent.period_end,
    }),
    onSuccess: (_digest, intent) => {
      if (!active.current) return
      finishIndividualGeneration(intent)
      setGenerateOpen(false)
      toast.success("Reporte generado. Revisa su nueva versión.")
    },
    onError: (err, intent) => {
      if (isConfirmedFailure(err)) {
        clearDigestGeneration(userId, intent.operation_key)
        setPendingIndividual(null)
        toast.error(getErrorMessage(err, "No se pudo generar el reporte."))
      } else {
        setPendingIndividual(intent)
        toast.error("No se pudo confirmar el resultado. Conservamos la misma solicitud para comprobarla o reintentarla sin duplicar versiones.")
      }
    },
  })

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: DigestStatus }) =>
      digestsApi.updateStatus(id, status),
    onSuccess: () => {
      if (!active.current) return
      queryClient.invalidateQueries({ queryKey: reportPolicyKeys.preview })
      queryClient.invalidateQueries({ queryKey: reportPolicyKeys.external })
      queryClient.invalidateQueries({ queryKey: ["digests"] })
      queryClient.invalidateQueries({ queryKey: ["incidents"] })
      toast.success("Estado actualizado")
    },
    onError: (err) => toast.error(getErrorMessage(err, "Error al actualizar estado")),
  })

  const renderMutation = useMutation({
    mutationFn: ({ id, format }: { id: number; epoch: number; format: "slack" | "email" }) => digestsApi.render(id, format),
    onSuccess: (data, request) => {
      if (!isLivePreview(request, previewRequest)) return
      setPreviewContent(data.rendered)
      setPreviewReady(true)
    },
    onError: (error, request) => { if (isLivePreview(request, previewRequest)) setPreviewError(getErrorMessage(error, "No se pudo cargar esta versión. Vuelve a intentarlo.")) },
  })

  const discordPreviewMutation = useMutation({
    mutationFn: ({ id }: { id: number; epoch: number }) => digestsApi.render(id, "slack"),
    onSuccess: (data, request) => {
      if (!isLivePreview(request, discordRequest)) return
      setDiscordPreviewContent(data.rendered)
      setDiscordIsEditing(false)
      setDiscordReady(true)
    },
    onError: (error, request) => { if (isLivePreview(request, discordRequest)) setDiscordError(getErrorMessage(error, "No se pudo cargar esta versión para Discord.")) },
  })

  const discordSendCustomMutation = useMutation({
    mutationFn: ({ id, content }: { id: number; epoch: number; content: string }) => discordApi.sendDigest(id, content),
    onSuccess: (data, request) => {
      if (!active.current) return
      queryClient.invalidateQueries({ queryKey: ["deliveries"] })
      queryClient.invalidateQueries({ queryKey: reportPolicyKeys.preview })
      queryClient.invalidateQueries({ queryKey: reportPolicyKeys.external })
      if (isLivePreview(request, discordRequest)) deliveryToast(data)
    },
    onError: (error, request) => { if (isLivePreview(request, discordRequest)) toast.error(getErrorMessage(error, "No se pudo confirmar el envío. Comprueba los recibos antes de reintentarlo.")) },
  })

  const handleDiscordPreview = (digest: Digest) => {
    const request = { id: digest.id, epoch: discordRequest.current.epoch + 1 }
    discordRequest.current = request
    setDiscordPreviewDigest(digest)
    setDiscordPreviewContent("")
    setDiscordIsEditing(false)
    setDiscordReady(false)
    setDiscordError("")
    discordPreviewMutation.mutate(request)
  }
  const closeDiscordPreview = () => {
    discordRequest.current = { id: 0, epoch: discordRequest.current.epoch + 1 }
    setDiscordPreviewDigest(null)
    setDiscordPreviewContent("")
    setDiscordReady(false)
  }
  const closePreview = () => {
    previewRequest.current = { id: 0, epoch: previewRequest.current.epoch + 1 }
    setPreviewDigest(null)
    setPreviewContent("")
    setPreviewReady(false)
  }

  // La misma confirmación de entrega que el editor (`DigestExternalDelivery`),
  // a mano desde la lista: antes sólo estaba dentro del editor y en la lista
  // sólo se veía la opción histórica "enviado", deshabilitada.
  const deliverMutation = useMutation({
    mutationFn: (digest: Digest) => reportPolicyApi.recordExternalEvent(digest.id, "confirmed", crypto.randomUUID()),
    onSuccess: (_result, digest) => {
      if (!active.current) return
      toast.success(`Reporte de ${digest.client_name || "este cliente"} marcado como entregado`)
    },
    onError: (err) => toast.error(getErrorMessage(err, "No se pudo marcar como entregado")),
    onSettled: () => {
      if (!active.current) return
      queryClient.invalidateQueries({ queryKey: reportPolicyKeys.preview })
      queryClient.invalidateQueries({ queryKey: reportPolicyKeys.external })
      queryClient.invalidateQueries({ queryKey: ["digests"] })
      queryClient.invalidateQueries({ queryKey: ["incidents"] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => digestsApi.delete(id),
    onSuccess: () => {
      if (!active.current) return
      queryClient.invalidateQueries({ queryKey: reportPolicyKeys.preview })
      queryClient.invalidateQueries({ queryKey: reportPolicyKeys.external })
      queryClient.invalidateQueries({ queryKey: ["digests"] })
      queryClient.invalidateQueries({ queryKey: ["incidents"] })
      toast.success("Reporte eliminado")
    },
    onError: (err) => toast.error(getErrorMessage(err, "Error al eliminar el reporte")),
  })

  const genPeriod = genKind === "custom" ? { start: genPeriodStart, end: genPeriodEnd } : lastClosedPeriod(genKind, today)
  const openGenerate = () => {
    setSelectedClientId(filterClient)
    setGenKind(cadence ?? "weekly")
    setGenerateOpen(true)
  }

  const handleDelete = (digest: Digest) => {
    setDigestToDelete(digest)
  }

  const handleGenerate = () => {
    if (!canWrite || generateMutation.isPending) return
    if (pendingIndividual) {
      generateMutation.mutate(pendingIndividual)
      return
    }
    if (!selectedClientId || !canGenerateForSelectedClient) return
    if (!genPeriod.start || !genPeriod.end || genPeriod.end < genPeriod.start) {
      toast.error("Indica las dos fechas del periodo, en orden.")
      return
    }
    const generation_key = newDigestGenerationKey()
    const intent: IndividualDigestIntent = {
      kind: "individual",
      operation_key: generation_key,
      generation_key,
      client_id: selectedClientId as number,
      tone: selectedTone,
      period_start: genPeriod.start,
      period_end: genPeriod.end,
    }
    if (!persistDigestGeneration(userId, intent)) {
      toast.error("El navegador no pudo guardar la clave de recuperación. No se ha enviado la solicitud.")
      return
    }
    setPendingIndividual(intent)
    generateMutation.mutate(intent)
  }

  const handlePreview = (digest: Digest, fmt: "slack" | "email") => {
    const request = { id: digest.id, epoch: previewRequest.current.epoch + 1, format: fmt }
    previewRequest.current = request
    setPreviewReady(false)
    setPreviewError("")
    setPreviewDigest(digest)
    setPreviewFormat(fmt)
    setPreviewContent("")
    renderMutation.mutate(request)
  }

  const handleCopyToClipboard = async () => {
    const content = previewContent
    if (!content || !previewReady || !previewDigest || previewRequest.current.id !== previewDigest.id) return
    try {
      await navigator.clipboard.writeText(content)
      toast.success("Copiado al portapapeles")
    } catch {
      toast.error("Error al copiar")
    }
  }

  const handleQuickCopy = async (digest: Digest, format: "slack" | "email" | "email_plain") => {
    const epoch = ++copyEpoch.current
    try {
      const data = await digestsApi.render(digest.id, format)
      if (!active.current || copyEpoch.current !== epoch) return
      await navigator.clipboard.writeText(data.rendered)
      const labels: Record<string, string> = { slack: "Slack", email: "Email HTML", email_plain: "Texto plano" }
      toast.success(`${labels[format] || format} copiado`)
    } catch (err) {
      if (active.current && copyEpoch.current === epoch) toast.error(getErrorMessage(err, "Error al copiar"))
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Reportes</h1>
          <p className="text-muted-foreground">El reporte semanal y el mensual de cada cliente: prepáralos, revísalos y márcalos como entregados.</p>
        </div>
        {canWrite && <Button onClick={openGenerate} disabled={!canViewClients} title={!canViewClients ? "Necesitas acceso a clientes para elegir una generación individual" : undefined}>
          <Sparkles className="w-4 h-4 mr-2" />Preparar uno
        </Button>}
      </div>

      {(pendingIndividual || generationStorageFailed) && <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm space-y-2">
        {generationStorageFailed ? <p>No se pudo leer el almacenamiento de recuperación. No prepares otro reporte hasta recargar en un navegador que permita almacenamiento local.</p> : <>
          <p>Hay una preparación individual sin respuesta confirmada. Se conserva su clave para evitar versiones duplicadas.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={recoveryQuery.isFetching || generateMutation.isPending} onClick={() => void recoveryQuery.refetch()}>{recoveryQuery.isFetching ? "Comprobando…" : "Comprobar resultado"}</Button>
            {canWrite && <Button size="sm" disabled={recoveryQuery.isFetching || generateMutation.isPending} onClick={() => pendingIndividual && generateMutation.mutate(pendingIndividual)}>Reintentar la misma solicitud</Button>}
            {/* Salida si nunca llega a generarse: sólo tras comprobar que no hay versión. */}
            {recoveryQuery.isError && httpStatusOf(recoveryQuery.error) === 404 && (
              <Button size="sm" variant="ghost" disabled={recoveryQuery.isFetching || generateMutation.isPending} onClick={() => setDiscardPending(true)}>Descartar la solicitud</Button>
            )}
          </div>
          {recoveryQuery.isError && <p>{(recoveryQuery.error as { response?: { status?: number } })?.response?.status === 404 ? "Todavía no hay una versión confirmada. Puedes comprobar de nuevo o reintentar la misma solicitud." : "No se pudo comprobar el resultado. La solicitud sigue guardada."}</p>}
        </>}
      </div>}

      <ConfirmDialog
        open={discardPending}
        onOpenChange={setDiscardPending}
        title="¿Descartar esta solicitud?"
        description="No consta ninguna versión creada con ella. Se olvida y podrás preparar el reporte de nuevo."
        confirmLabel="Descartar"
        onConfirm={() => {
          if (pendingIndividual) {
            clearDigestGeneration(userId, pendingIndividual.operation_key)
            setPendingIndividual(null)
          }
          setDiscardPending(false)
        }}
      />

      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Tipo de reporte" className="inline-flex rounded-lg border border-border p-0.5">
          {([undefined, ...CADENCES] as const).map((value) => (
            <button key={value ?? "todos"} type="button" aria-pressed={cadence === value} onClick={() => setCadence(value)}
              className={cn("min-h-9 rounded-md px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand", cadence === value ? "bg-muted font-semibold text-foreground" : "text-muted-foreground hover:text-foreground")}>
              {value === "weekly" ? "Semanal" : value === "monthly" ? "Mensual" : "Los dos"}
            </button>
          ))}
        </div>
        <div className="w-56">
          <Select aria-label="Filtrar por cliente" value={String(filterClient)} onChange={(e) => setFilterClient(e.target.value ? Number(e.target.value) : "")}>
            <option value="">Todos los clientes</option>
            {filterClient && !clients.some(client => client.id === filterClient) && <option value={filterClient}>Cliente #{filterClient}</option>}
            {clients.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
        </div>
        {filterClient && <Button variant="ghost" size="sm" onClick={() => setFilterClient("")}><ArrowLeft className="size-4 mr-1" />Todos los clientes</Button>}
      </div>

      <ReportBoard clientId={filterClient || undefined} cadence={cadence} />

      {/* Preparar en lote es una herramienta secundaria: plegada, salvo que venga de
          un aviso o con una selección pendiente de confirmar. Con un cliente elegido
          sobra: sus reportes se preparan arriba. */}
      {(!filterClient || !!expectedPeriod || hasPendingCohort) && <details className="group rounded-lg border border-border" open={!!expectedPeriod || hasPendingCohort}>
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium">Preparar varios a la vez</summary>
        <div className="border-t border-border">
          <DigestCohort clientId={filterClient || undefined} expectedPeriod={expectedPeriod} />
        </div>
      </details>}

      <div><h2 className="text-lg font-semibold">Historial{cadence && `: ${reportLabel(cadence).toLowerCase()}`}</h2><p className="text-sm text-muted-foreground">{canWrite ? "Abre una versión para revisar su texto y confirmar la entrega al cliente. Discord es distribución interna." : "Abre una versión para consultar su texto y sus fuentes."}</p></div>
      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="w-40">
          <Select aria-label="Filtrar por estado" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value as DigestStatus | "")}>
            <option value="">Todos los estados</option>
            <option value="draft">Borrador</option>
            <option value="reviewed">Revisado</option>
            <option value="sent">Marcado como enviado (histórico)</option>
          </Select>
        </div>
        <div className="flex items-center gap-1.5">
          <Input
            type="date"
            value={filterPeriodFrom}
            onChange={(e) => setFilterPeriodFrom(e.target.value)}
            className="w-36 h-9"
            title="Periodo desde"
          />
          <span className="text-muted-foreground text-sm">—</span>
          <Input
            type="date"
            value={filterPeriodTo}
            onChange={(e) => setFilterPeriodTo(e.target.value)}
            className="w-36 h-9"
            title="Periodo hasta"
          />
        </div>
      </div>

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead>Reporte</TableHead>
                <TableHead>Periodo</TableHead>
                <TableHead>Tono</TableHead>
                <TableHead>Entrega al cliente</TableHead>
                <TableHead>Estado interno</TableHead>
                <TableHead>Generado</TableHead>
                <TableHead className="text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8">
                    <Loader2 className="w-6 h-6 mx-auto animate-spin opacity-40" />
                  </TableCell>
                </TableRow>
              ) : isError && !digestPages ? (
                <TableRow><TableCell colSpan={8}><div role="alert" className="py-4 text-center">No se pudo cargar el historial. <Button variant="outline" size="sm" onClick={() => void refetch()}>Reintentar historial</Button></div></TableCell></TableRow>
              ) : digests.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={8} className="py-12">
                    <div className="flex flex-col items-center">
                      <FileText className="h-8 w-8 text-muted-foreground/30 mb-3" />
                      <p className="text-sm font-medium text-foreground mb-1">Sin reportes</p>
                      <p className="text-xs text-muted-foreground">Genera arriba el que toque o usa «Preparar uno».</p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                digests.map((digest) => (
                  <TableRow key={digest.id}>
                    <TableCell className="font-medium">
                      <Link to={`/digests/${digest.id}/edit`} className="hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-sm">{digest.client_name || "—"}</Link>
                    </TableCell>
                    <TableCell>{digest.cadence === "weekly" ? "Semanal" : digest.cadence === "monthly" ? "Mensual" : "A medida"}</TableCell>
                    <TableCell>
                      <Link to={`/digests/${digest.id}/edit`} className="hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-sm">
                        {digest.period_start && digest.period_end
                          ? `${format(new Date(digest.period_start + "T12:00:00"), "d MMM yyyy", { locale: es })} — ${format(new Date(digest.period_end + "T12:00:00"), "d MMM yyyy", { locale: es })}`
                          : "—"}
                      </Link>
                    </TableCell>
                    <TableCell>{toneLabels[digest.tone]}</TableCell>
                    <TableCell>
                      {digest.delivered_at
                        ? <span className="text-sm"><Badge variant="success">Entregado</Badge> <span className="text-xs text-muted-foreground">{format(new Date(digest.delivered_at), "d MMM", { locale: es })}{digest.delivered_by_name ? ` · ${digest.delivered_by_name}` : ""}</span></span>
                        : <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                            <span>Sin entregar</span>
                            {canWrite && (
                              <Button size="sm" variant="outline" className="h-7 text-xs" disabled={deliverMutation.isPending}
                                aria-label={`Marcar como entregado el reporte de ${digest.client_name || "este cliente"} (versión #${digest.id})`}
                                onClick={() => setDigestToDeliver(digest)}>
                                Marcar como entregado
                              </Button>
                            )}
                          </span>}
                    </TableCell>
                    <TableCell>
                      {canWrite ? <Select
                        value={digest.status}
                        aria-label={`Estado histórico de versión #${digest.id}`}
                        disabled={statusMutation.isPending}
                        onChange={(e) => statusMutation.mutate({ id: digest.id, status: e.target.value as DigestStatus })}
                        className="w-48 h-8 text-sm"
                      >
                        <option value="draft">Borrador</option>
                        <option value="reviewed">Revisado</option>
                        {/* Sólo para las versiones antiguas que ya lo tienen: lo que cuenta es la entrega. */}
                        {digest.status === "sent" && <option value="sent" disabled>Marcado como enviado (histórico)</option>}
                      </Select> : <span className="text-sm">{statusLabels[digest.status]}</span>}
                    </TableCell>
                    <TableCell>
                      {digest.generated_at
                        ? format(new Date(digest.generated_at), "d MMM HH:mm", { locale: es })
                        : "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end items-center gap-1">
                        {/* Edición */}
                        <Button
                          variant="ghost"
                          size="sm"
                          title={canWrite ? "Editar y revisar entrega" : "Consultar versión"}
                          aria-label={`${canWrite ? "Editar" : "Consultar"} reporte de ${digest.client_name}, versión #${digest.id}`}
                          onClick={() => navigate(`/digests/${digest.id}/edit`)}
                        >
                          {canWrite ? <Pencil className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </Button>
                        <ActionMenu
                          label={`Más acciones del reporte de ${digest.client_name}, versión #${digest.id}`}
                          items={[
                            { label: "Vista previa", icon: <Eye className="w-4 h-4" />, onSelect: () => handlePreview(digest, "slack") },
                            { label: "Descargar PDF", icon: <FileDown className="w-4 h-4" />, onSelect: () => void downloadPdfWithToast(() => digestsApi.pdf(digest.id)) },
                            { label: "Copiar para Slack", icon: <ClipboardCopy className="w-4 h-4" />, onSelect: () => handleQuickCopy(digest, "slack") },
                            { label: "Copiar para email (texto)", icon: <FileText className="w-4 h-4" />, onSelect: () => handleQuickCopy(digest, "email_plain") },
                            ...(canWrite ? [{ label: "Discord interno…", icon: <MessageCircle className="w-4 h-4" />, onSelect: () => handleDiscordPreview(digest) }] : []),
                            ...(canWrite && digest.status !== "sent" && digest.can_delete === true
                              ? [{ label: "Eliminar", icon: <Trash2 className="w-4 h-4" />, destructive: true, disabled: deleteMutation.isPending, onSelect: () => handleDelete(digest) }]
                              : []),
                          ]}
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {digestPages && <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Mostrando {digests.length} {digests.length === 1 ? "versión" : "versiones"}.</p>
        {isFetchNextPageError && <p role="alert" className="text-sm">No se pudieron cargar las versiones anteriores. Las que ya ves se conservan.</p>}
        {hasNextPage && <Button variant="outline" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>{isFetchingNextPage ? <><Loader2 className="size-4 mr-2 animate-spin" />Cargando versiones…</> : isFetchNextPageError ? "Reintentar versiones anteriores" : "Cargar versiones anteriores"}</Button>}
      </div>}

      {cadence !== "weekly" && <LocalReportHistory clientId={filterClient} />}

      {/* Generate Dialog */}
      <Dialog open={generateOpen} onOpenChange={setGenerateOpen}>
        <DialogHeader>
          <DialogTitle>Preparar un reporte</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 pt-4">
          <p className="text-sm text-muted-foreground">Se creará un borrador con el trabajo del período elegido. Podrás revisarlo antes de compartirlo; generar no envía ningún mensaje.</p>
          <div className="space-y-2">
            <Label htmlFor="individual-client">Cliente</Label>
            <Select id="individual-client" disabled={generateMutation.isPending || !!pendingIndividual} value={String(pendingIndividual?.client_id ?? selectedClientId)} onChange={(e) => setSelectedClientId(e.target.value ? Number(e.target.value) : "")}>
              <option value="">Selecciona cliente...</option>
              {clients.filter(client => client.status === "active" && !client.is_internal).map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
            {!isAdmin && selectedClientId && !pendingIndividual && (
              selectedPolicy.isPending ? <p role="status" className="text-sm text-muted-foreground">Comprobando quién prepara este reporte…</p> :
              !canGenerateForSelectedClient ? <div role="status" className="space-y-2 text-sm text-muted-foreground">
                <p>{selectedPolicy.isError ? "No tienes asignada la preparación de este cliente, o no se pudo consultar su configuración." : selectedPolicy.data?.responsible_user_id === userId && !selectedPolicy.data.responsible_can_prepare ? "Ya no puedes preparar reportes para este cliente. Comprueba que tu cuenta esté activa y conserve el permiso de edición de Reportes." : "Este cliente necesita una política de reportes con tu usuario como responsable."} Pide a un administrador que lo revise en Cliente → Reportes.</p>
                <Button size="sm" variant="outline" onClick={() => void selectedPolicy.refetch()}>Comprobar configuración de nuevo</Button>
              </div> : null
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="individual-tone">Tono</Label>
            <Select id="individual-tone" disabled={generateMutation.isPending || !!pendingIndividual} value={pendingIndividual?.tone ?? selectedTone} onChange={(e) => setSelectedTone(e.target.value as DigestTone)}>
              <option value="cercano">Cercano</option>
              <option value="formal">Formal</option>
              <option value="equipo">Equipo</option>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="individual-kind">Reporte</Label>
            {pendingIndividual ? <p id="individual-kind" className="text-sm">{pendingIndividual.period_start && pendingIndividual.period_end ? periodText(pendingIndividual.period_start, pendingIndividual.period_end) : "Última semana cerrada"}</p> : <>
              <Select id="individual-kind" disabled={generateMutation.isPending} value={genKind} onChange={(e) => setGenKind(e.target.value as ReportCadence | "custom")}>
                <option value="weekly">Semanal · última semana cerrada</option>
                <option value="monthly">Mensual · mes anterior</option>
                <option value="custom">Otro periodo</option>
              </Select>
              {genKind === "custom" ? <div className="flex items-center gap-2">
                <Input type="date" value={genPeriodStart} onChange={(e) => setGenPeriodStart(e.target.value)} className="flex-1" aria-label="Inicio del período" />
                <span className="text-muted-foreground text-sm">—</span>
                <Input type="date" value={genPeriodEnd} onChange={(e) => setGenPeriodEnd(e.target.value)} className="flex-1" aria-label="Fin del período" />
              </div> : <p className="text-sm text-muted-foreground">{periodText(genPeriod.start, genPeriod.end)}</p>}
            </>}
          </div>
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="outline" onClick={() => setGenerateOpen(false)}>Cancelar</Button>
            <Button onClick={handleGenerate} disabled={(!selectedClientId && !pendingIndividual) || (!pendingIndividual && !canGenerateForSelectedClient) || generateMutation.isPending || generationStorageFailed}>
              {generateMutation.isPending ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Generando...</>
              ) : (
                <><Sparkles className="w-4 h-4 mr-2" />{pendingIndividual ? "Reintentar misma solicitud" : "Generar borrador"}</>
              )}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Preview Dialog */}
      <Dialog open={!!previewDigest} onOpenChange={(open) => { if (!open) closePreview() }}>
        <DialogHeader>
          <DialogTitle>
            Vista previa — {previewDigest?.client_name} · Versión #{previewDigest?.id} ({previewFormat === "slack" ? "Slack" : "Email"})
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 pt-4">
          <div className="flex gap-2 mb-2">
            <Button
              variant={previewFormat === "slack" ? "default" : "outline"}
              size="sm"
              onClick={() => previewDigest && handlePreview(previewDigest, "slack")}
            >
              Slack
            </Button>
            <Button
              variant={previewFormat === "email" ? "default" : "outline"}
              size="sm"
              onClick={() => previewDigest && handlePreview(previewDigest, "email")}
            >
              Email
            </Button>
          </div>

          {previewError ? <div role="alert" className="text-sm">{previewError} <Button variant="outline" size="sm" onClick={() => previewDigest && handlePreview(previewDigest, previewFormat)}>Reintentar vista previa</Button></div> : !previewReady ? (
            <div className="flex justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin opacity-40" />
            </div>
          ) : previewFormat === "slack" ? (
            <pre className="bg-muted p-4 rounded-lg text-sm whitespace-pre-wrap max-h-[60vh] overflow-auto">
              {previewContent}
            </pre>
          ) : (
            <div
              className="border rounded-lg max-h-[60vh] overflow-auto"
              dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(previewContent) }}
            />
          )}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={closePreview}>Cerrar</Button>
            <Button onClick={handleCopyToClipboard} disabled={!previewReady || !previewContent}>
              <Copy className="w-4 h-4 mr-2" />
              Copiar
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Discord preview/edit dialog */}
      <Dialog open={!!discordPreviewDigest} onOpenChange={(open) => { if (!open) closeDiscordPreview() }}>
        <DialogHeader>
          <DialogTitle>
            Compartir en Discord interno — {discordPreviewDigest?.client_name} · Versión #{discordPreviewDigest?.id}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 pt-4">
          <p className="text-sm text-muted-foreground">Compartir aquí no envía el reporte al cliente ni confirma su recepción.</p>
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted-foreground">
              {discordIsEditing ? "Edita el contenido antes de enviar" : "Revisa el contenido antes de enviar a Discord"}
            </p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDiscordIsEditing(!discordIsEditing)}
              disabled={!discordReady || discordSendCustomMutation.isPending}
            >
              <Pencil className="w-4 h-4 mr-1" />
              {discordIsEditing ? "Vista previa" : "Editar"}
            </Button>
          </div>

          {discordError ? <div role="alert" className="text-sm">{discordError} <Button variant="outline" size="sm" onClick={() => discordPreviewDigest && handleDiscordPreview(discordPreviewDigest)}>Reintentar vista previa de Discord</Button></div> : !discordReady ? (
            <div className="flex justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin opacity-40" />
            </div>
          ) : discordIsEditing ? (
            <textarea
              className="w-full min-h-[300px] rounded-md border border-input bg-transparent px-3 py-2 text-sm font-mono"
              aria-label="Texto para Discord interno"
              disabled={discordSendCustomMutation.isPending}
              value={discordPreviewContent}
              onChange={(e) => setDiscordPreviewContent(e.target.value)}
            />
          ) : (
            <pre className="bg-muted p-4 rounded-lg text-sm whitespace-pre-wrap max-h-[60vh] overflow-auto">
              {discordPreviewContent}
            </pre>
          )}

          {discordPreviewDigest && <DeliveryReceipts sourceKind="digest" sourceId={discordPreviewDigest.id} />}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={closeDiscordPreview}>
              Cancelar
            </Button>
            <Button
              onClick={() => { if (discordPreviewDigest && canWrite && discordReady && discordRequest.current.id === discordPreviewDigest.id && !discordSendCustomMutation.isPending) discordSendCustomMutation.mutate({ ...discordRequest.current, content: discordPreviewContent }) }}
              disabled={!discordPreviewDigest || !canWrite || !discordReady || !discordPreviewContent.trim() || discordSendCustomMutation.isPending}
            >
              {discordSendCustomMutation.isPending ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Send className="w-4 h-4 mr-2" />
              )}
              Compartir en Discord interno
            </Button>
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={digestToDeliver !== null}
        onOpenChange={(open) => !open && setDigestToDeliver(null)}
        title={`Confirmar entrega de la versión #${digestToDeliver?.id ?? ""}`}
        description={`Confirma solo si tú u otra persona entregaste este reporte de ${digestToDeliver?.client_name || "este cliente"} fuera de The Agency. Se puede corregir desde el editor.`}
        confirmLabel="Confirmar entrega"
        tone="default"
        onConfirm={() => {
          if (digestToDeliver) deliverMutation.mutate(digestToDeliver)
          setDigestToDeliver(null)
        }}
      />

      <ConfirmDialog
        open={digestToDelete !== null}
        onOpenChange={(open) => !open && setDigestToDelete(null)}
        title="Eliminar reporte"
        description={`¿Eliminar el reporte de ${digestToDelete?.client_name || "este cliente"}? Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar"
        onConfirm={() => {
          if (digestToDelete) deleteMutation.mutate(digestToDelete.id)
        }}
      />

    </div>
  )
}
