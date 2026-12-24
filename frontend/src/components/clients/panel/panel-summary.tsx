import { useState } from "react"
import { Link } from "react-router-dom"
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from "recharts"
import { Button } from "@/components/ui/button"
import { ClientStatusBadge } from "@/components/clients/client-status"
import { DeltaBadge } from "@/components/clients/delta-badge"
import { ClientAvatar } from "./client-card"
import { formatInt, formatShortDay } from "@/lib/seo-control"
import type { ClientSearchPanel, ClientStatusRow } from "@/lib/types"

const TOOLTIP_STYLE = { backgroundColor: "#2a2a28", border: "1px solid rgba(254, 230, 48, 0.3)", color: "#f5f5f0", fontSize: 12 }

/** Suma de las webs de todos los clientes del grupo, día a día. */
export function PanelTotal({ total }: { total: NonNullable<ClientSearchPanel["total"]> }) {
  const start = new Date(`${total.start}T12:00:00Z`).getTime()
  const series = total.clicks_series.map((clicks, i) => ({
    day: formatShortDay(new Date(start + i * 86_400_000).toISOString().slice(0, 10)),
    Clics: clicks,
    Impresiones: total.impressions_series[i],
  }))
  return (
    <section aria-label="Todas las webs" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Todas las webs <span className="font-normal text-muted-foreground">· {total.sites}</span></h2>
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="mono !text-3xl font-bold">{formatInt(total.clicks)}</span>
            <span className="text-sm text-blue-500">clics de Google</span>
            <DeltaBadge value={total.clicks_change_pct} suffix=" %" digits={1} />
            <span className="text-xs text-muted-foreground">antes {formatInt(total.clicks_previous)}</span>
          </p>
        </div>
        <p className="flex flex-wrap items-baseline gap-x-2 text-right">
          <span className="mono !text-lg font-semibold">{formatInt(total.impressions)}</span>
          <span className="text-sm text-violet-400">impresiones</span>
          <DeltaBadge value={total.impressions_change_pct} suffix=" %" digits={1} />
        </p>
      </div>
      <div className="h-36">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={series}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(138,138,128,0.15)" />
            <XAxis dataKey="day" fontSize={11} tick={{ fill: "#8a8a80" }} interval="preserveStartEnd" minTickGap={40} />
            <YAxis yAxisId="clicks" fontSize={11} tick={{ fill: "#8a8a80" }} width={48} tickFormatter={formatInt} />
            <YAxis yAxisId="impressions" orientation="right" fontSize={11} tick={{ fill: "#8a8a80" }} width={64} tickFormatter={formatInt} />
            <ChartTooltip formatter={(value) => formatInt(Number(value))} contentStyle={TOOLTIP_STYLE} />
            <Area yAxisId="impressions" type="monotone" dataKey="Impresiones" stroke="#a78bfa" fill="#a78bfa" fillOpacity={0.12} />
            <Area yAxisId="clicks" type="monotone" dataKey="Clics" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.25} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <p className="text-xs text-muted-foreground">Search Console, del {formatShortDay(total.start)} al {formatShortDay(total.as_of)} (último día que tienen todas) frente al periodo anterior.
        {total.stale && <span className="text-amber-600 dark:text-amber-400"> La importación está parada: estas cifras no son de ahora.</span>}</p>
    </section>
  )
}

const SHOWN = 4

/** Clientes en Actuar o Vigilar, con su motivo principal. */
export function NeedsAttention({ rows }: { rows: ClientStatusRow[] }) {
  const [all, setAll] = useState(false)
  const pending = rows.filter((row) => row.status === "act" || row.status === "watch")
  if (pending.length === 0) return null
  return (
    <section aria-label="Necesitan atención" className="space-y-2">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">Necesitan atención <span className="font-normal text-muted-foreground">· {pending.length}</span></h2>
        {pending.length > SHOWN && (
          <Button type="button" variant="ghost" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Ver menos" : `Ver los ${pending.length}`}</Button>
        )}
      </div>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {(all ? pending : pending.slice(0, SHOWN)).map((row) => (
          <li key={row.client_id}>
            <Link to={`/clients/${row.client_id}`} className="block h-full space-y-1.5 rounded-xl border border-border bg-muted/40 p-3 hover:bg-muted">
              <span className="flex items-center gap-2">
                <ClientAvatar id={row.client_id} name={row.client_name} />
                <span className="min-w-0 flex-1 truncate text-xs font-medium">{row.client_name}</span>
                <ClientStatusBadge status={row.status} />
              </span>
              <span className="block text-sm font-medium">{row.reasons[0]}</span>
              <span className="block text-xs text-muted-foreground">{row.seo?.as_of ? `Google: datos hasta el ${formatShortDay(row.seo.as_of)}` : "Sin cifras de Google"}</span>
              {row.reasons.length > 1 && <span className="block text-xs text-muted-foreground">y {row.reasons.length - 1} {row.reasons.length === 2 ? "motivo" : "motivos"} más</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
