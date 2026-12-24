import { useState } from "react"
import { Link } from "react-router-dom"
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from "recharts"
import { Button, buttonVariants } from "@/components/ui/button"
import { ClientStatusBadge } from "@/components/clients/client-status"
import { DeltaBadge } from "@/components/clients/delta-badge"
import { ClientAvatar } from "./client-card"
import { needsAttention, stepView, type StepView } from "@/lib/client-panel"
import { formatInt, formatShortDay } from "@/lib/seo-control"
import type { ClientSearchPanel, ClientStatusRow } from "@/lib/types"

const TOOLTIP_STYLE = { backgroundColor: "#2a2a28", border: "1px solid rgba(254, 230, 48, 0.3)", color: "#f5f5f0", fontSize: 12 }

/** Suma de las webs de todos los clientes del grupo, día a día. Va dentro de su tarjeta. */
export function PanelTotal({ total }: { total: NonNullable<ClientSearchPanel["total"]> }) {
  const start = new Date(`${total.start}T12:00:00Z`).getTime()
  const series = total.clicks_series.map((clicks, i) => ({
    day: formatShortDay(new Date(start + i * 86_400_000).toISOString().slice(0, 10)),
    Clics: clicks,
    Impresiones: total.impressions_series[i],
  }))
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="mono !text-2xl font-bold">{formatInt(total.clicks)}</span>
          <span className="text-sm text-blue-500">clics</span>
          <DeltaBadge value={total.clicks_change_pct} suffix=" %" digits={1} />
          <span className="text-xs text-muted-foreground">antes {formatInt(total.clicks_previous)}</span>
        </p>
        <p className="flex flex-wrap items-baseline gap-x-2 text-right">
          <span className="mono !text-lg font-semibold">{formatInt(total.impressions)}</span>
          <span className="text-sm text-violet-400">impresiones</span>
          <DeltaBadge value={total.impressions_change_pct} suffix=" %" digits={1} />
        </p>
      </div>
      <div className="h-28">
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
    </>
  )
}

/** Responsable y fecha del siguiente paso; vacío si quien mira no puede verlos. */
function StepMeta({ step }: { step: StepView }) {
  return (
    <>
      {step.owner && <span className="block text-sm font-medium">{step.owner}</span>}
      {step.when && <span className="block text-xs text-muted-foreground">{step.when}</span>}
    </>
  )
}

const moreReasons = (row: ClientStatusRow) => row.reasons.length > 1
  ? `y ${row.reasons.length - 1} ${row.reasons.length === 2 ? "motivo" : "motivos"} más` : null

/** Cabecera: el cliente que más atención pide, por qué, quién lo lleva y el botón para resolverlo. */
export function FocusCard({ rows }: { rows: ClientStatusRow[] }) {
  const row = rows.find(needsAttention)
  if (!row) {
    const measured = rows.some((item) => item.status === "ok")
    return (
      <section aria-label="Necesita atención" className="flex flex-col justify-center gap-1 rounded-xl border border-border bg-card p-5">
        <h2 className="text-lg font-semibold">{measured ? "Nada pide atención" : "Sin señales que medir"}</h2>
        <p className="text-sm text-muted-foreground">{measured ? "Ningún cliente tiene motivos para actuar o vigilar ahora mismo." : "Faltan datos o permisos para saber cómo va cada cliente."}</p>
      </section>
    )
  }
  const step = stepView(row)
  const more = moreReasons(row)
  return (
    <section aria-label="Necesita atención" className={`flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-5 ${row.status === "act" ? "border-red-500/50" : "border-amber-500/50"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-xs font-semibold text-muted-foreground">Necesita atención</h2>
        <ClientStatusBadge status={row.status} />
      </div>
      <div className="space-y-1.5">
        <p className="flex items-center gap-2 text-sm">
          <ClientAvatar id={row.client_id} name={row.client_name} />
          <Link to={`/clients/${row.client_id}`} className="min-w-0 truncate font-medium hover:underline">{row.client_name}</Link>
        </p>
        <p className="text-xl font-semibold leading-snug">{row.reasons[0]}</p>
        {step.text && <p className="text-sm">{step.text}</p>}
        {more && <p className="text-xs text-muted-foreground" title={row.reasons.slice(1).join(" · ")}>{more}</p>}
      </div>
      <div className="mt-auto flex flex-wrap items-end justify-between gap-3">
        <p><StepMeta step={step} /></p>
        <Link to={step.action.href} aria-label={`${step.action.label}: ${row.client_name}`} className={buttonVariants({ size: "sm" })}>{step.action.label}</Link>
      </div>
    </section>
  )
}

const SHOWN = 5
const COLUMNS = "lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.8fr)_minmax(0,1fr)_9rem]"

/** El resto de clientes en Actuar o Vigilar (el primero ya está en la cabecera). */
export function FollowUp({ rows }: { rows: ClientStatusRow[] }) {
  const [all, setAll] = useState(false)
  const pending = rows.filter(needsAttention).slice(1)
  if (pending.length === 0) return null
  return (
    <section aria-label="También piden atención" className="space-y-2">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">También piden atención <span className="font-normal text-muted-foreground">· {pending.length}</span></h2>
        {pending.length > SHOWN && (
          <Button type="button" variant="ghost" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Ver menos" : `Ver los ${pending.length}`}</Button>
        )}
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div aria-hidden="true" className={`hidden gap-4 bg-muted/50 px-4 py-2 text-xs text-muted-foreground lg:grid ${COLUMNS}`}>
          <span>Cliente</span><span>Estado y próximo paso</span><span>Responsable y fecha</span><span className="text-right">Acción</span>
        </div>
        <ul className="divide-y divide-border">
          {(all ? pending : pending.slice(0, SHOWN)).map((row) => {
            const step = stepView(row)
            const more = moreReasons(row)
            return (
              <li key={row.client_id} className={`grid grid-cols-1 items-center gap-x-4 gap-y-2 px-4 py-3 ${COLUMNS}`}>
                <span className="flex min-w-0 items-center gap-2">
                  <ClientAvatar id={row.client_id} name={row.client_name} />
                  <Link to={`/clients/${row.client_id}`} className="min-w-0 flex-1 truncate text-sm font-medium hover:underline">{row.client_name}</Link>
                  <ClientStatusBadge status={row.status} />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{row.reasons[0]}{more && <span className="font-normal text-muted-foreground" title={row.reasons.slice(1).join(" · ")}> {more}</span>}</span>
                  {step.text && <span className="block text-xs text-muted-foreground">{step.text}</span>}
                </span>
                <span className="min-w-0"><StepMeta step={step} /></span>
                <Link to={step.action.href} aria-label={`${step.action.label}: ${row.client_name}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} justify-self-start lg:justify-self-end`}>{step.action.label}</Link>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
