import { useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Gauge, RefreshCw } from "lucide-react"
import { clientMetricsApi } from "@/lib/api"
import { clientSeoKeys } from "@/lib/query-keys"
import type { PageSpeedResult } from "@/lib/types"
import { SPEED_CLASS, SPEED_LABEL, formatSpeed, scoreCategory } from "@/lib/metrics"
import { formatTimeAgo, getErrorMessage, cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

type Strategy = "mobile" | "desktop"

const FIELD_LABELS: { key: "lcp_ms" | "inp_ms" | "cls"; label: string }[] = [
  { key: "lcp_ms", label: "Carga (LCP)" },
  { key: "inp_ms", label: "Respuesta (INP)" },
  { key: "cls", label: "Estabilidad (CLS)" },
]
const LAB_LABELS: { key: keyof PageSpeedResult["lab"]; label: string }[] = [
  { key: "lcp_ms", label: "LCP" },
  { key: "fcp_ms", label: "FCP" },
  { key: "tbt_ms", label: "Bloqueo total" },
  { key: "cls", label: "CLS" },
  { key: "speed_index_ms", label: "Speed Index" },
]

/** Velocidad de la web (PageSpeed Insights). Se mide al pulsar: tarda ~20 s y gasta cuota. */
export function PageSpeedCard({ clientId, website }: { clientId: number; website: string | null }) {
  const [strategy, setStrategy] = useState<Strategy>("mobile")
  const [requested, setRequested] = useState<Record<Strategy, boolean>>({ mobile: false, desktop: false })
  // "Volver a medir" salta la caché de 6 h del servidor; se lee una sola vez.
  const refresh = useRef(false)

  const query = useQuery({
    queryKey: clientSeoKeys.pagespeed(clientId, strategy),
    queryFn: async () => {
      const again = refresh.current
      refresh.current = false
      return clientMetricsApi.pagespeed(clientId, { strategy, refresh: again })
    },
    enabled: requested[strategy],
    staleTime: Infinity,
    retry: false,
  })
  const data = query.data
  const measure = (again: boolean) => {
    if (requested[strategy]) {
      refresh.current = again
      void query.refetch()
    } else {
      setRequested((r) => ({ ...r, [strategy]: true }))
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base"><Gauge className="h-4 w-4" /> Velocidad de la web</CardTitle>
        <div className="flex items-center gap-1 bg-muted/30 p-1 rounded-lg border border-border" role="group" aria-label="Dispositivo">
          {(["mobile", "desktop"] as const).map((value) => (
            <Button key={value} size="sm" variant={strategy === value ? "default" : "ghost"} className="h-7 text-xs"
              aria-pressed={strategy === value} onClick={() => setStrategy(value)}>
              {value === "mobile" ? "Móvil" : "Ordenador"}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {!website ? (
          <p className="text-sm text-muted-foreground">El cliente no tiene web en su ficha.</p>
        ) : !requested[strategy] ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-muted-foreground">Mide la portada con PageSpeed Insights (tarda unos 20 segundos).</p>
            <Button size="sm" onClick={() => measure(false)}>Medir velocidad</Button>
          </div>
        ) : query.isFetching ? (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Midiendo… (unos 20 segundos)</p>
            <Skeleton className="h-24 w-full" />
          </div>
        ) : query.isError ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm text-muted-foreground">{getErrorMessage(query.error, "PageSpeed no ha respondido.")}</p>
            <Button size="sm" variant="ghost" onClick={() => measure(false)}><RefreshCw className="h-4 w-4 mr-1" /> Reintentar</Button>
          </div>
        ) : data ? (
          <PageSpeedResultView data={data} onRemeasure={() => measure(true)} />
        ) : null}
      </CardContent>
    </Card>
  )
}

function PageSpeedResultView({ data, onRemeasure }: { data: PageSpeedResult; onRemeasure: () => void }) {
  const category = scoreCategory(data.score)
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-6">
        <div className="text-center">
          <p className={cn("mono text-4xl font-bold", category && SPEED_CLASS[category])}>{data.score ?? "—"}</p>
          <p className="text-xs text-muted-foreground">Nota de Lighthouse</p>
        </div>
        <div className="flex-1 min-w-[16rem]">
          <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">
            Usuarios reales (Chrome, 28 días{data.field?.scope === "origin" ? ", toda la web" : ""})
          </p>
          {data.field ? (
            <div className="grid grid-cols-3 gap-3">
              {FIELD_LABELS.map(({ key, label }) => {
                const metric = data.field?.metrics[key]
                return (
                  <div key={key}>
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className={cn("mono font-semibold", metric?.category && SPEED_CLASS[metric.category])}>
                      {formatSpeed(key, metric?.value)}
                    </p>
                    {metric?.category && <p className="text-[11px] text-muted-foreground">{SPEED_LABEL[metric.category]}</p>}
                  </div>
                )
              })}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Google no tiene datos de usuarios reales de esta web (poco tráfico de Chrome).</p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
        <span className="font-medium">Laboratorio:</span>
        {LAB_LABELS.map(({ key, label }) => (
          <span key={key}>{label} <span className="mono text-foreground">{formatSpeed(key, data.lab[key])}</span></span>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span className="truncate">
          {data.url}{data.fetched_at ? ` · medida ${formatTimeAgo(data.fetched_at)}` : ""}{data.cached ? " (guardada)" : ""}
        </span>
        <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={onRemeasure}>
          <RefreshCw className="h-3.5 w-3.5 mr-1" /> Volver a medir
        </Button>
      </div>
    </div>
  )
}
