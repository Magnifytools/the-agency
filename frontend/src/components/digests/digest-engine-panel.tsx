import { TrendingUp } from "lucide-react"
import type { DigestEngine } from "@/lib/types"
import { Card, CardContent } from "@/components/ui/card"
import { engineNumber } from "@/lib/engine"
import { formatInstant } from "@/components/web/uptime-status"

interface Props {
  engine: DigestEngine
  include: boolean
  canWrite: boolean
  onIncludeChange: (value: boolean) => void
}

/** Bloque «SEO (Engine)» del resumen semanal: cifras agregadas de la última foto de Engine y si se incluye. */
export function DigestEnginePanel({ engine, include, canWrite, onIncludeChange }: Props) {
  const days = engine.period_days ?? 30
  const ai = engine.ai_visibility
  const rows: [string, string][] = [
    [`Contenidos publicados (${days} d)`, engineNumber(engine.published_in_period)],
    [`URLs nuevas (${days} d)`, engineNumber(engine.new_urls)],
    ["Curación pendiente", engineNumber(engine.curation_pending)],
    ["Alertas abiertas", engineNumber(engine.open_alerts)],
  ]
  if (ai) {
    rows.push(["Búsquedas vigiladas en IA", engineNumber(ai.queries)])
    rows.push(["Nos cita / menciona la IA", `${engineNumber(ai.aio_cited)} / ${engineNumber(ai.aio_mentioned)}`])
  }
  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
            SEO (Engine)
          </h2>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={include} disabled={!canWrite} onChange={(e) => onIncludeChange(e.target.checked)} />
            Incluir en el resumen
          </label>
        </div>
        <table className="w-full text-sm">
          <tbody className="divide-y divide-border">
            {rows.map(([label, value]) => (
              <tr key={label}>
                <td className="py-1.5">{label}</td>
                <td className="py-1.5 text-right font-medium">{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-muted-foreground">
          Datos de Engine del {formatInstant(engine.fetched_at)}. Sólo cifras agregadas; las pinta el código, la IA no las redacta.
        </p>
      </CardContent>
    </Card>
  )
}
