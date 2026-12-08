import type { ReactNode } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { ExternalLink, RefreshCw, TrendingUp } from "lucide-react"
import { engineApi } from "@/lib/api"
import { engineNumber } from "@/lib/engine"
import { engineKeys } from "@/lib/query-keys"
import type { ClientEngineView, EngineSummary } from "@/lib/types"
import { getErrorMessage } from "@/lib/utils"
import { useAuth } from "@/context/auth-context"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { formatInstant } from "@/components/web/uptime-status"
import { formatDay } from "@/lib/gsc"

interface Props {
  clientId: number
  /** Ir a Ajustes → «Cliente en Engine». */
  onOpenSettings?: () => void
}

const LINK_LABELS: Record<string, string> = { dashboard: "Panel", curation: "Curación" }
const CATEGORY_LABELS: Record<string, string> = { decay: "decadencia", cannibalizacion: "canibalización", thin: "contenido pobre" }
const SOURCE_LABELS: Record<string, string> = { decay_drop: "decadencia", crawl_errors: "errores de rastreo", sitemap_missing: "sitemap" }
const MAINTENANCE_LABELS: Record<string, string> = { done: "completo", partial: "parcial", failed: "fallido" }

type Row = [label: string, value: string]

function Block({ title, rows, note, unavailable = false }: { title: string; rows: Row[] | null; note?: ReactNode; unavailable?: boolean }) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      {rows === null ? (
        <p className="mt-2 text-sm text-muted-foreground">{unavailable ? "Sin datos (no disponible)." : "Sin datos en Engine."}</p>
      ) : (
        <dl className="mt-2 space-y-1 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-2">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="mono font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {note && <p className="mt-2 text-[11px] text-muted-foreground">{note}</p>}
    </div>
  )
}

/** Bloques del resumen: un bloque ausente (la función no existe en Engine) no se pinta; uno a null dice "sin datos". */
function SummaryBlocks({ summary }: { summary: EngineSummary }) {
  const days = summary.period.days
  const blocks: ReactNode[] = []
  const down = new Set(summary.unavailable ?? [])
  if (summary.inventory !== undefined) {
    const b = summary.inventory
    blocks.push(<Block key="inventory" unavailable={down.has("inventory")} title="Inventario" rows={b && [
      ["URLs", engineNumber(b.urls_total)], ["Publicadas", engineNumber(b.published)],
      [`Nuevas (${days} d)`, engineNumber(b.new_in_period)], ["Fuera del sitemap", engineNumber(b.missing_from_sitemap)],
    ]} />)
  }
  if (summary.content !== undefined) {
    const b = summary.content
    blocks.push(<Block key="content" unavailable={down.has("content")} title="Contenido" rows={b && [
      ["Briefings en curso", engineNumber(b.briefings_in_progress)],
      [`Entregados (${days} d)`, engineNumber(b.briefings_delivered_in_period)],
      [`Publicados (${days} d)`, engineNumber(b.published_in_period)],
    ]} />)
  }
  if (summary.curation !== undefined) {
    const b = summary.curation
    const categories = Object.entries(b?.by_category ?? {})
      .filter(([, n]) => n != null)
      .map(([key, n]) => [CATEGORY_LABELS[key] ?? key, engineNumber(n)] as Row)
    blocks.push(<Block key="curation" unavailable={down.has("curation")} title="Curación pendiente" rows={b && [["Total", engineNumber(b.pending_total)], ...categories]} />)
  }
  if (summary.decay !== undefined) {
    const b = summary.decay
    blocks.push(<Block key="decay" unavailable={down.has("decay")} title="Decadencia" rows={b && [
      ["Abiertas (alta)", engineNumber(b.open_high)], ["Abiertas (total)", engineNumber(b.open_total)],
    ]} />)
  }
  if (summary.search !== undefined) {
    const b = summary.search
    blocks.push(<Block key="search" unavailable={down.has("search")} title="Búsqueda" rows={b && [
      ["Clics", engineNumber(b.clicks)], ["Impresiones", engineNumber(b.impressions)],
      ["Posición media", b.avg_position == null ? "—" : b.avg_position.toLocaleString("es-ES", { maximumFractionDigits: 1 })],
    ]} note={b?.window_days ? `${b.start && b.end ? `Del ${formatDay(b.start)} al ${formatDay(b.end)}` : `Últimos ${b.window_days} días`}, suma por página de las URLs del inventario${b.urls_measured != null ? ` (${engineNumber(b.urls_measured)} medidas)` : ""}.` : undefined} />)
  }
  if (summary.ai_visibility !== undefined) {
    const b = summary.ai_visibility
    blocks.push(<Block key="ai" unavailable={down.has("ai_visibility")} title="Visibilidad en IA" rows={b && [
      ["Búsquedas vigiladas", engineNumber(b.queries)], ["Con resumen de IA", engineNumber(b.aio_present)],
      ["Nos cita", engineNumber(b.aio_cited)], ["Nos menciona", engineNumber(b.aio_mentioned)],
      ["Top 10 orgánico", engineNumber(b.organic_top10)],
    ]} note={b?.last_run_at ? `Última medición: ${formatInstant(b.last_run_at)}.` : undefined} />)
  }
  return <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{blocks}</div>
}

function Freshness({ view }: { view: ClientEngineView }) {
  const snapshot = view.snapshot!
  const freshness = snapshot.summary.data_freshness
  const parts = [`Datos de Engine del ${formatInstant(snapshot.summary.generated_at)}`]
  if (freshness?.last_maintenance_at) {
    const status = freshness.last_maintenance_status
    parts.push(`último mantenimiento ${formatInstant(freshness.last_maintenance_at)}${status ? ` (${MAINTENANCE_LABELS[status] ?? status})` : ""}`)
  }
  if (freshness?.last_crawl_at) parts.push(`último rastreo ${formatInstant(freshness.last_crawl_at)}`)
  return (
    <p className="text-xs text-muted-foreground">
      {parts.join(" · ")}. Traídos a The Agency el {formatInstant(snapshot.fetched_at)}.
    </p>
  )
}

/** Tarjeta «SEO · Engine» de la ficha: la última foto guardada del resumen de Engine. */
export function EngineSeoCard({ clientId, onOpenSettings }: Props) {
  const { hasPermission } = useAuth()
  const canWrite = hasPermission("clients", true)
  const qc = useQueryClient()
  const key = engineKeys.view(clientId)
  const { data: view, isError } = useQuery({ queryKey: key, queryFn: () => engineApi.view(clientId) })
  const refreshMut = useMutation({
    mutationFn: () => engineApi.refresh(clientId),
    onSuccess: (next) => {
      qc.setQueryData(key, next)
      toast.success("Resumen de Engine actualizado")
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  })

  if (isError || !view || !view.linked) return null
  const snapshot = view.snapshot
  const links = Object.entries(snapshot?.summary.links ?? {})
  const openUrl = view.engine_url ?? snapshot?.summary.links.dashboard ?? null

  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <TrendingUp className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> SEO · Engine
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {openUrl && (
              <a href={openUrl} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline">
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Abrir en Engine
              </a>
            )}
            {canWrite && view.configured && (
              <Button size="sm" variant="outline" disabled={refreshMut.isPending} onClick={() => refreshMut.mutate()}>
                <RefreshCw className={`mr-1 h-3.5 w-3.5 ${refreshMut.isPending ? "animate-spin" : ""}`} aria-hidden="true" />
                {refreshMut.isPending ? "Actualizando…" : "Actualizar"}
              </Button>
            )}
          </div>
        </div>

        {!view.configured && (
          <p role="status" className="rounded-md bg-muted p-3 text-sm">
            La integración con Engine no está configurada en el servidor: no se actualiza.
            {snapshot ? " Se enseña la última foto guardada." : ""}
          </p>
        )}

        {snapshot ? (
          <>
            <Freshness view={view} />
            <SummaryBlocks summary={snapshot.summary} />
            <div className="space-y-2">
              <p className="text-sm font-medium">
                Alertas abiertas: <span className="mono">{engineNumber(snapshot.open_alerts)}</span>
              </p>
              {(snapshot.alert_sources_unavailable ?? []).length > 0 && (
                <p className="text-xs text-amber-600">
                  Engine no pudo revisar: {snapshot.alert_sources_unavailable!.map((k) => SOURCE_LABELS[k] ?? k).join(", ")}.
                  Sus alertas se quedan como estaban hasta la próxima pasada.
                </p>
              )}
              {snapshot.alerts.length > 0 && (
                <ul className="space-y-1.5">
                  {snapshot.alerts.map((alert) => (
                    <li key={alert.id} className="flex flex-wrap items-start gap-2 text-sm">
                      <Badge variant={alert.severity === "high" ? "destructive" : "warning"}>
                        {alert.severity === "high" ? "Alta" : "Media"}
                      </Badge>
                      <span className="min-w-0 flex-1">
                        {alert.engine_url ? (
                          <a href={alert.engine_url} target="_blank" rel="noopener noreferrer" className="hover:underline">{alert.title}</a>
                        ) : alert.title}
                        {alert.detail && <span className="block text-xs text-muted-foreground">{alert.detail}</span>}
                      </span>
                      <span className="text-xs text-muted-foreground">{formatInstant(alert.detected_at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {links.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {links.map(([name, url]) => (
                  <a key={name} href={url} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs hover:bg-muted">
                    <ExternalLink className="h-3 w-3" aria-hidden="true" /> {LINK_LABELS[name] ?? name}
                  </a>
                ))}
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Todavía no hay datos de Engine para este cliente. Se traen cada 6 horas
            {canWrite && view.configured ? " o al pulsar «Actualizar»" : ""}.
            {onOpenSettings && (
              <> <button type="button" className="underline hover:text-foreground" onClick={onOpenSettings}>Ver el enlace en Ajustes</button>.</>
            )}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
