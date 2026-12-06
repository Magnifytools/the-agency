import { Gauge } from "lucide-react"
import type { DigestKpis } from "@/lib/types"
import { Card, CardContent } from "@/components/ui/card"
import { DeltaBadge } from "@/components/clients/delta-badge"
import { formatMetricValue, metricDeltaProps } from "@/lib/metrics"
import { reportProfileLabel } from "@/lib/report-profile"

interface Props {
  kpis: DigestKpis
  include: boolean
  canWrite: boolean
  onIncludeChange: (value: boolean) => void
}

/** Indicadores clave del tipo de informe en el resumen mensual: cifras calculadas y si se incluyen. */
export function DigestKpisPanel({ kpis, include, canWrite, onIncludeChange }: Props) {
  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Gauge className="h-4 w-4 text-muted-foreground" />
            Indicadores clave · {reportProfileLabel(kpis.profile)}
          </h2>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={include} disabled={!canWrite} onChange={(e) => onIncludeChange(e.target.checked)} />
            Incluir en el resumen
          </label>
        </div>
        {!kpis.complete && (
          <p className="text-xs text-amber-500">Cifras provisionales: Google aún no ha cerrado todos los días del mes.</p>
        )}
        <table className="w-full text-sm" aria-label="Indicadores clave">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="py-1 text-left font-normal">Indicador</th>
              <th className="py-1 text-right font-normal">Mes</th>
              <th className="py-1 text-right font-normal">Mes anterior</th>
              <th className="py-1 text-right font-normal">Cambio</th>
              <th className="py-1 text-right font-normal">Año anterior</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {kpis.metrics.map((metric) => {
              const delta = metricDeltaProps({ unit: metric.unit, change_kind: metric.unit === "number" ? "pct" : "points" })
              return (
                <tr key={metric.key}>
                  <td className="py-1.5">{metric.label}</td>
                  <td className="py-1.5 text-right font-medium">{formatMetricValue(metric)}</td>
                  <td className="py-1.5 text-right text-muted-foreground">{formatMetricValue({ unit: metric.unit, value: metric.previous })}</td>
                  <td className="py-1.5 text-right">
                    {metric.change == null ? "—" : <DeltaBadge value={metric.change} invert={metric.lower_is_better} {...delta} />}
                  </td>
                  <td className="py-1.5 text-right">
                    {metric.year_change == null ? "—" : <DeltaBadge value={metric.year_change} invert={metric.lower_is_better} {...delta} />}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <p className="text-xs text-muted-foreground">
          Según el tipo de informe del cliente. Cifras calculadas con lo importado de Search Console y GA4; la IA no las ve ni las redacta.
        </p>
      </CardContent>
    </Card>
  )
}
