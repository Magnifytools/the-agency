import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from "recharts"
import { BarChart3, MapPin, RefreshCw, Search, Settings } from "lucide-react"
import { clientMetricsApi } from "@/lib/api"
import { clientSeoKeys } from "@/lib/query-keys"
import type { Client, ClientMetricsSummary, KeyMetric, MetricsBusinessBlock, MetricsPreset, MetricsTopRow } from "@/lib/types"
import { reportProfileLabel } from "@/lib/report-profile"
import {
  METRICS_PRESETS, formatMetricValue, formatRange, metricDeltaProps, metricIsInverted, metricsParams,
  sourceMessage, yesterday,
} from "@/lib/metrics"
import { formatInt, formatPosition, formatShortDay } from "@/lib/seo-control"
import { gscErrorLabel } from "@/lib/gsc"
import { ga4ErrorLabel } from "@/lib/ga4"
import { BUSINESS_FIGURES, BUSINESS_OPTIONAL, gbpErrorLabel } from "@/lib/gbp"
import { getErrorMessage } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { DeltaBadge } from "@/components/clients/delta-badge"
import { MetricsLiveCard } from "./metrics-live-card"
import { PageSpeedCard } from "./pagespeed-card"

interface Props {
  client: Pick<Client, "id" | "website" | "report_profile">
  /** Vista de quien no es del equipo: sin avisos de configuración. */
  external?: boolean
  /** Lleva a Ajustes del cliente; `foco` = la tarjeta («informe» por defecto, «gbp»). */
  onOpenSettings?: (foco?: string) => void
}

const STALE_TIME = 10 * 60_000
const TOOLTIP_STYLE = { backgroundColor: "#2a2a28", border: "1px solid rgba(254, 230, 48, 0.3)", color: "#f5f5f0", fontSize: 12 }

/**
 * Pestaña "Métricas" (Resultados), al estilo de Site Kit: un periodo, su
 * comparación y las métricas clave según el tipo de informe del cliente.
 */
export function MetricsTab({ client, external = false, onOpenSettings }: Props) {
  const [preset, setPreset] = useState<MetricsPreset>("28d")
  const [start, setStart] = useState("")
  const [end, setEnd] = useState("")
  const params = metricsParams(preset, start, end)

  const query = useQuery({
    queryKey: clientSeoKeys.metrics(client.id, params ?? {}),
    queryFn: () => clientMetricsApi.summary(client.id, params!),
    enabled: params !== null,
    staleTime: STALE_TIME,
  })
  const data = query.data

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2"><BarChart3 className="h-5 w-5" /> Métricas</h2>
        {!external && <p className="text-xs text-muted-foreground">
          Tipo de informe: <span className="font-medium text-foreground">{reportProfileLabel(client.report_profile)}</span>
          {onOpenSettings && (
            <button type="button" className="ml-1 underline hover:text-foreground" onClick={() => onOpenSettings()}>
              {client.report_profile ? "cambiar" : "elegir"}
            </button>
          )}
        </p>}
        {data && (
          <p className="text-xs text-muted-foreground">
            {formatRange(data.period.current.start, data.period.current.end)} · frente a{" "}
            {formatRange(data.period.previous.start, data.period.previous.end)}
            {data.period.natural_month ? " (mes anterior)" : ""} y al año anterior
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 bg-muted/30 p-1 rounded-lg border border-border" role="group" aria-label="Periodo">
          {METRICS_PRESETS.map((p) => (
            <Button key={p.value} size="sm" variant={preset === p.value ? "default" : "ghost"} className="h-7 text-xs"
              aria-pressed={preset === p.value} onClick={() => setPreset(p.value)}>
              {p.label}
            </Button>
          ))}
          <Button size="sm" variant={preset === "custom" ? "default" : "ghost"} className="h-7 text-xs"
            aria-pressed={preset === "custom"} onClick={() => setPreset("custom")}>
            Rango
          </Button>
        </div>
        {preset === "custom" && (
          <div className="flex items-center gap-1">
            <Input type="date" aria-label="Desde" className="h-8 w-36 text-xs" value={start} max={end || yesterday()}
              onChange={(e) => setStart(e.target.value)} />
            <span className="text-xs text-muted-foreground">a</span>
            <Input type="date" aria-label="Hasta" className="h-8 w-36 text-xs" value={end} min={start || undefined}
              max={yesterday()} onChange={(e) => setEnd(e.target.value)} />
          </div>
        )}
      </div>
    </div>
  )

  if (params === null) {
    return <div className="space-y-4">{header}<p className="text-sm text-muted-foreground">Elige inicio y fin del rango.</p></div>
  }
  if (query.isLoading) {
    return (
      <div className="space-y-4">
        {header}
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div>
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }
  if (query.isError || !data) {
    return (
      <div className="space-y-4">
        {header}
        <Card><CardContent className="py-8 text-center space-y-3">
          <p className="text-sm text-muted-foreground">{getErrorMessage(query.error, "No se pudieron cargar las métricas.")}</p>
          <Button size="sm" variant="ghost" onClick={() => void query.refetch()}><RefreshCw className="h-4 w-4 mr-1" /> Reintentar</Button>
        </CardContent></Card>
      </div>
    )
  }

  // A quien no es del equipo no se le explica qué falta por conectar: esa fuente no sale.
  const shows = (status: string) => !external || status === "ok"
  const keyMetrics = external ? data.key_metrics.filter((metric) => metric.value != null) : data.key_metrics

  return (
    <div className="space-y-4">
      {header}
      {!client.report_profile && !external && (
        <Card><CardContent className="py-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            Sin tipo de informe: se enseñan las métricas básicas. Elige si es local, captación de leads, ecommerce o contenidos.
          </p>
          {onOpenSettings && (
            <Button size="sm" variant="outline" onClick={() => onOpenSettings()}><Settings className="h-4 w-4 mr-1" /> Elegir tipo</Button>
          )}
        </CardContent></Card>
      )}
      {keyMetrics.length > 0 && <KeyMetricsGrid metrics={keyMetrics} />}
      {shows(data.search.status) && <SearchCard data={data} />}
      {shows(data.analytics.status) && <AnalyticsCard data={data} />}
      {data.analytics.status === "ok" && params && (
        <MetricsLiveCard clientId={client.id} params={params} profile={client.report_profile ?? null} />
      )}
      {data.business_profile && shows(data.business_profile.status) && <BusinessProfileCard block={data.business_profile} onOpenSettings={onOpenSettings} />}
      {(!external || client.website) && <PageSpeedCard clientId={client.id} website={client.website ?? null} />}
      {external && keyMetrics.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay datos de Google en este periodo.</p>}
    </div>
  )
}

function KeyMetricsGrid({ metrics }: { metrics: KeyMetric[] }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" aria-label="Métricas clave">
      {metrics.map((metric) => {
        const delta = metricDeltaProps(metric)
        const invert = metricIsInverted(metric)
        return (
          <Card key={metric.key}>
            <CardContent className="pt-5 space-y-1">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{metric.label}</p>
              <p className="mono text-2xl font-semibold">{formatMetricValue(metric)}</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  Periodo anterior
                  {metric.change != null
                    ? <DeltaBadge value={metric.change} invert={invert} {...delta} />
                    : <span>—</span>}
                </span>
                <span className="flex items-center gap-1">
                  Año anterior
                  {metric.year_change != null
                    ? <DeltaBadge value={metric.year_change} invert={invert} {...delta} />
                    : <span>—</span>}
                </span>
              </div>
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}

function Unavailable({ title, icon, message }: { title: string; icon: ReactNode; message: string }) {
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2 text-base">{icon} {title}</CardTitle></CardHeader>
      <CardContent><p className="text-sm text-muted-foreground">{message}</p></CardContent>
    </Card>
  )
}

function SearchCard({ data }: { data: ClientMetricsSummary }) {
  const search = data.search
  const icon = <Search className="h-4 w-4" />
  if (search.status !== "ok" || !search.current) {
    const status = search.status === "ok" ? "not_synced" : search.status
    const message = (search.status === "not_synced" && gscErrorLabel(search.error_code)) || sourceMessage("search", status)
    return <Unavailable title="Búsqueda de Google" icon={icon} message={message} />
  }
  const series = (search.series ?? []).map((row) => ({ day: formatShortDay(row.date), Clics: row.clicks, Impresiones: row.impressions }))
  const detail = search.detail
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base">{icon} Búsqueda de Google</CardTitle>
        {search.site_url && <span className="text-xs text-muted-foreground truncate">{search.site_url}</span>}
      </CardHeader>
      <CardContent className="space-y-4">
        {!search.complete && search.last_data_date && (
          <p className="text-xs text-amber-500">Search Console tiene datos hasta el {formatShortDay(search.last_data_date)}: el periodo aún no está completo.</p>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <Total label="Clics" value={formatInt(search.current.clicks)} prev={search.previous?.clicks} cur={search.current.clicks} />
          <Total label="Impresiones" value={formatInt(search.current.impressions)} prev={search.previous?.impressions} cur={search.current.impressions} />
          <Total label="CTR" value={search.current.ctr == null ? "—" : `${search.current.ctr.toLocaleString("es-ES", { maximumFractionDigits: 2 })} %`} />
          <Total label="Posición media" value={formatPosition(search.current.position)} />
        </div>
        {series.length > 1 && (
          <div className="h-56" aria-label="Clics e impresiones por día">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(138,138,128,0.15)" />
                <XAxis dataKey="day" fontSize={11} tick={{ fill: "#8a8a80" }} interval="preserveStartEnd" />
                <YAxis yAxisId="clicks" fontSize={11} tick={{ fill: "#8a8a80" }} width={40} />
                <YAxis yAxisId="impressions" orientation="right" fontSize={11} tick={{ fill: "#8a8a80" }} width={48} />
                <ChartTooltip formatter={(value) => formatInt(Number(value))} contentStyle={TOOLTIP_STYLE} />
                <Area yAxisId="impressions" type="monotone" dataKey="Impresiones" stroke="#a78bfa" fill="#a78bfa" fillOpacity={0.12} />
                <Area yAxisId="clicks" type="monotone" dataKey="Clics" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.25} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
        {detail?.brand && (
          <p className="text-xs text-muted-foreground">
            De los clics de búsquedas que Google identifica: {formatInt(detail.brand.brand_clicks)} de marca y{" "}
            {formatInt(detail.brand.generic_clicks)} genéricas. Otros {formatInt(detail.brand.hidden_clicks)} vienen de búsquedas que Google oculta.
          </p>
        )}
        {detail?.available ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <TopTable title="Búsquedas principales" rows={detail.queries} />
            <TopTable title="Páginas principales" rows={detail.pages} />
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Búsquedas y páginas sólo para periodos dentro de los últimos 120 días.
          </p>
        )}
      </CardContent>
    </Card>
  )
}

function pct(cur: number, prev: number | null | undefined): number | null {
  if (prev == null || prev <= 0) return null
  return Math.round(((cur - prev) * 1000) / prev) / 10
}

function Total({ label, value, cur, prev }: { label: string; value: string; cur?: number; prev?: number | null }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mono text-lg font-semibold flex items-center gap-2">
        {value}
        {cur != null && <DeltaBadge value={pct(cur, prev)} digits={1} />}
      </p>
    </div>
  )
}

function TopTable({ title, rows }: { title: string; rows: MetricsTopRow[] }) {
  return (
    <div className="rounded-lg border border-border">
      <p className="px-3 py-2 text-xs font-bold uppercase tracking-wider text-muted-foreground border-b border-border">{title}</p>
      {rows.length === 0 ? (
        <p className="px-3 py-4 text-sm text-muted-foreground">Sin datos en el periodo.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="sr-only"><tr><th>{title}</th><th>Clics</th><th>Cambio</th><th>Posición</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-b border-border/50 last:border-0">
                <td className="px-3 py-1.5 max-w-0 w-full truncate" title={row.key}>{row.label}</td>
                <td className="px-2 py-1.5 mono text-right">{formatInt(row.clicks)}</td>
                <td className="px-2 py-1.5 text-right"><DeltaBadge value={row.clicks_change_pct} digits={1} /></td>
                <td className="px-3 py-1.5 mono text-right text-muted-foreground">{formatPosition(row.position)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function AnalyticsCard({ data }: { data: ClientMetricsSummary }) {
  const analytics = data.analytics
  const icon = <BarChart3 className="h-4 w-4" />
  if (analytics.status !== "ok" || !analytics.current) {
    const status = analytics.status === "ok" ? "not_synced" : analytics.status
    const message = (analytics.status === "not_synced" && ga4ErrorLabel(analytics.error_code)) || sourceMessage("analytics", status)
    return <Unavailable title="Visitas y conversiones (GA4)" icon={icon} message={message} />
  }
  const series = (analytics.series ?? []).map((row) => ({ day: formatShortDay(row.date), Visitas: row.sessions, Conversiones: row.key_events }))
  const leads = analytics.leads
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2 text-base">{icon} Visitas y conversiones (GA4)</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {!analytics.complete && analytics.last_data_date && (
          <p className="text-xs text-amber-500">GA4 tiene datos hasta el {formatShortDay(analytics.last_data_date)}: el periodo aún no está completo.</p>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <Total label="Visitas" value={formatInt(analytics.current.sessions)} cur={analytics.current.sessions} prev={analytics.previous?.sessions} />
          <Total label="Conversiones" value={analytics.current.key_events.toLocaleString("es-ES")} cur={analytics.current.key_events} prev={analytics.previous?.key_events} />
          <Total label="Tasa de conversión" value={analytics.current.conversion_rate == null ? "—" : `${analytics.current.conversion_rate.toLocaleString("es-ES", { maximumFractionDigits: 2 })} %`} />
          <Total label="Visitas desde IA" value={formatInt(analytics.current.ai_sessions)} cur={analytics.current.ai_sessions} prev={analytics.previous?.ai_sessions} />
        </div>
        {series.length > 1 && (
          <div className="h-48" aria-label="Visitas y conversiones por día">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(138,138,128,0.15)" />
                <XAxis dataKey="day" fontSize={11} tick={{ fill: "#8a8a80" }} interval="preserveStartEnd" />
                <YAxis yAxisId="s" fontSize={11} tick={{ fill: "#8a8a80" }} width={40} />
                <YAxis yAxisId="k" orientation="right" fontSize={11} tick={{ fill: "#8a8a80" }} width={40} />
                <ChartTooltip formatter={(value) => Number(value).toLocaleString("es-ES")} contentStyle={TOOLTIP_STYLE} />
                <Area yAxisId="s" type="monotone" dataKey="Visitas" stroke="#FEE630" fill="#FEE630" fillOpacity={0.18} />
                <Area yAxisId="k" type="monotone" dataKey="Conversiones" stroke="#22c55e" fill="#22c55e" fillOpacity={0.15} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
        {leads && (
          <div className="rounded-lg border border-border">
            <p className="px-3 py-2 text-xs font-bold uppercase tracking-wider text-muted-foreground border-b border-border flex items-center gap-2">
              Leads por página de entrada · {formatInt(leads.current)}
              <DeltaBadge value={pct(leads.current, leads.previous)} digits={1} />
            </p>
            {leads.landings.length === 0 ? (
              <p className="px-3 py-4 text-sm text-muted-foreground">Sin leads en el periodo.</p>
            ) : (
              <ul className="text-sm">
                {leads.landings.map((row) => (
                  <li key={row.landing_page} className="flex justify-between gap-2 px-3 py-1.5 border-b border-border/50 last:border-0">
                    <span className="truncate" title={row.landing_page}>{row.landing_page}</span>
                    <span className="mono">{formatInt(row.leads)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function monthLabel(value: string): string {
  return new Date(`${value}T12:00:00`).toLocaleDateString("es-ES", { month: "long", year: "numeric" })
}

/** Ficha de Google Business: lo importado de las fichas enlazadas (`gbp_metrics.py`). */
function BusinessProfileCard({ block, onOpenSettings }: { block: MetricsBusinessBlock; onOpenSettings?: (foco?: string) => void }) {
  const icon = <MapPin className="h-4 w-4" />
  const title = "Ficha de Google Business"
  if (block.status === "not_linked") {
    return (
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-base">{icon} {title}</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            Sin ficha enlazada. Enlázala en Ajustes del cliente para ver llamadas, cómo llegar, clics a la web y búsquedas.
          </p>
          {onOpenSettings && (
            <Button size="sm" variant="outline" onClick={() => onOpenSettings("gbp")}><Settings className="h-4 w-4 mr-1" /> Enlazar ficha</Button>
          )}
        </CardContent>
      </Card>
    )
  }
  if (block.status === "not_synced") {
    const error = block.locations.map((l) => gbpErrorLabel(l.error_code)).find(Boolean)
    return <Unavailable title={title} icon={icon}
      message={error ?? "La ficha aún no se ha importado. Se hará en la próxima importación diaria (trae 16 meses)."} />
  }
  const { current, previous } = block
  const optional = BUSINESS_OPTIONAL.filter(({ key }) => current[key] > 0 || (previous?.[key] ?? 0) > 0)
  const series = block.series.map((row) => ({ day: formatShortDay(row.date), Vistas: row.impressions, Acciones: row.actions }))
  const keywords = block.keywords
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base">{icon} {title}</CardTitle>
        <span className="text-xs text-muted-foreground truncate">
          {block.locations.map((l) => l.title ?? l.location_name).join(" · ")}
        </span>
      </CardHeader>
      <CardContent className="space-y-4">
        {!block.complete && block.last_data_date && (
          <p className="text-xs text-amber-500">Google Business tiene datos hasta el {formatShortDay(block.last_data_date)}: el periodo aún no está completo.</p>
        )}
        {block.pending_locations > 0 && (
          <p className="text-xs text-muted-foreground">{block.pending_locations} ficha(s) enlazada(s) aún sin importar: no suman todavía.</p>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          {[...BUSINESS_FIGURES, ...optional].map(({ key, label }) => (
            <Total key={key} label={label} value={formatInt(current[key])} cur={current[key]} prev={previous?.[key]} />
          ))}
        </div>
        {series.length > 1 && (
          <div className="h-48" aria-label="Vistas y acciones de la ficha por día">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(138,138,128,0.15)" />
                <XAxis dataKey="day" fontSize={11} tick={{ fill: "#8a8a80" }} interval="preserveStartEnd" />
                <YAxis yAxisId="views" orientation="right" fontSize={11} tick={{ fill: "#8a8a80" }} width={48} />
                <YAxis yAxisId="actions" fontSize={11} tick={{ fill: "#8a8a80" }} width={40} />
                <ChartTooltip formatter={(value) => formatInt(Number(value))} contentStyle={TOOLTIP_STYLE} />
                <Area yAxisId="views" type="monotone" dataKey="Vistas" stroke="#a78bfa" fill="#a78bfa" fillOpacity={0.12} />
                <Area yAxisId="actions" type="monotone" dataKey="Acciones" stroke="#22c55e" fill="#22c55e" fillOpacity={0.25} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
        <p className="text-xs text-muted-foreground">Acciones = llamadas + cómo llegar + clics a la web.</p>
        {block.by_location.length > 1 && (
          <ul className="text-sm rounded-lg border border-border" aria-label="Por ficha">
            {block.by_location.map((row) => (
              <li key={row.location_name} className="flex justify-between gap-2 px-3 py-1.5 border-b border-border/50 last:border-0">
                <span className="truncate">{row.title ?? row.location_name}</span>
                <span className="mono text-muted-foreground">{formatInt(row.impressions)} vistas · {formatInt(row.actions)} acciones</span>
              </li>
            ))}
          </ul>
        )}
        {keywords ? (
          <div className="rounded-lg border border-border">
            <p className="px-3 py-2 text-xs font-bold uppercase tracking-wider text-muted-foreground border-b border-border">
              Búsquedas con las que se vio · {monthLabel(keywords.month)}
            </p>
            <table className="w-full text-sm">
              <thead className="sr-only"><tr><th>Búsqueda</th><th>Vistas</th><th>Cambio</th></tr></thead>
              <tbody>
                {keywords.rows.map((row) => (
                  <tr key={row.keyword} className="border-b border-border/50 last:border-0">
                    <td className="px-3 py-1.5 max-w-0 w-full truncate" title={row.keyword}>{row.keyword}</td>
                    <td className="px-2 py-1.5 mono text-right">
                      {row.impressions != null ? formatInt(row.impressions) : `< ${formatInt(row.threshold ?? 0)}`}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {row.impressions != null && keywords.has_previous && <DeltaBadge value={pct(row.impressions, row.previous)} digits={1} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {keywords.total > keywords.rows.length && (
              <p className="px-3 py-2 text-xs text-muted-foreground">{formatInt(keywords.total)} búsquedas en total ese mes.</p>
            )}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Google da las búsquedas por mes cerrado: aún no hay ningún mes importado.</p>
        )}
      </CardContent>
    </Card>
  )
}
