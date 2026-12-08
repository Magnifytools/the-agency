import { useQuery } from "@tanstack/react-query"
import { Radio, RefreshCw } from "lucide-react"
import { clientMetricsApi } from "@/lib/api"
import { clientSeoKeys } from "@/lib/query-keys"
import type { MetricsQuery, ReportProfile } from "@/lib/types"
import { formatInt } from "@/lib/seo-control"
import { getErrorMessage } from "@/lib/utils"
import { formatCurrency } from "@/lib/format"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { DeltaBadge } from "@/components/clients/delta-badge"

interface Props {
  clientId: number
  params: MetricsQuery
  profile: ReportProfile | null
}

/** Canales, páginas de entrada y (ecommerce) compras de GA4, preguntados en vivo. */
export function MetricsLiveCard({ clientId, params, profile }: Props) {
  const query = useQuery({
    queryKey: clientSeoKeys.metricsLive(clientId, { ...params, profile }),
    queryFn: () => clientMetricsApi.analytics(clientId, params),
    staleTime: 30 * 60_000,
    retry: false,
  })
  const data = query.data

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base"><Radio className="h-4 w-4" /> De dónde llegan (GA4 en vivo)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {query.isLoading && <Skeleton className="h-40 w-full" />}
        {query.isError && (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm text-muted-foreground">{getErrorMessage(query.error, "GA4 no ha respondido.")}</p>
            <Button size="sm" variant="ghost" onClick={() => void query.refetch()}><RefreshCw className="h-4 w-4 mr-1" /> Reintentar</Button>
          </div>
        )}
        {data && (
          <>
            {data.ecommerce && (
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-xs text-muted-foreground">Compras</p>
                  <p className="mono text-lg font-semibold flex items-center gap-2">
                    {formatInt(data.ecommerce.purchases)} <DeltaBadge value={data.ecommerce.purchases_change_pct} digits={1} />
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Ingresos</p>
                  <p className="mono text-lg font-semibold flex items-center gap-2">
                    {formatCurrency(data.ecommerce.revenue)} <DeltaBadge value={data.ecommerce.revenue_change_pct} digits={1} />
                  </p>
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-lg border border-border overflow-x-auto">
                <p className="px-3 py-2 text-xs font-bold uppercase tracking-wider text-muted-foreground border-b border-border">Canales</p>
                {data.channels.length === 0 ? (
                  <p className="px-3 py-4 text-sm text-muted-foreground">Sin visitas en el periodo.</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-xs text-muted-foreground">
                        <th className="px-3 py-1 text-left font-normal">Canal</th>
                        <th className="px-2 py-1 text-right font-normal">Visitas</th>
                        <th className="px-2 py-1 text-right font-normal">Cambio</th>
                        <th className="px-3 py-1 text-right font-normal">Conv.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.channels.map((row) => (
                        <tr key={row.channel} className="border-t border-border/50">
                          <td className="px-3 py-1.5">{row.channel}</td>
                          <td className="px-2 py-1.5 mono text-right">{formatInt(row.sessions)}</td>
                          <td className="px-2 py-1.5 text-right"><DeltaBadge value={row.sessions_change_pct} digits={1} /></td>
                          <td className="px-3 py-1.5 mono text-right">{row.key_events.toLocaleString("es-ES")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <div className="rounded-lg border border-border">
                <p className="px-3 py-2 text-xs font-bold uppercase tracking-wider text-muted-foreground border-b border-border">Páginas de entrada</p>
                {data.landings.length === 0 ? (
                  <p className="px-3 py-4 text-sm text-muted-foreground">Sin visitas en el periodo.</p>
                ) : (
                  <ul className="text-sm">
                    {data.landings.map((row) => (
                      <li key={row.landing_page} className="flex justify-between gap-2 px-3 py-1.5 border-b border-border/50 last:border-0">
                        <span className="truncate" title={row.landing_page}>{row.landing_page}</span>
                        <span className="mono shrink-0">{formatInt(row.sessions)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">Consultado a Google al abrir la pestaña; se reutiliza 30 minutos.</p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
