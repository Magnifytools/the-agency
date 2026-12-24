import { useState } from "react"
import { Link } from "react-router-dom"
import { Button, buttonVariants } from "@/components/ui/button"
import { ClientStatusBadge } from "@/components/clients/client-status"
import { ClientAvatar } from "./client-card"
import { needsAttention, stepView, type StepView } from "@/lib/client-panel"
import type { ClientStatusRow } from "@/lib/types"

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
