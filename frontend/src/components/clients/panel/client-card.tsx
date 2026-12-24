import { Link } from "react-router-dom"
import { Pin, PinOff } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ClientStatusBadge } from "@/components/clients/client-status"
import { DeltaBadge } from "@/components/clients/delta-badge"
import { clientHue, initials, linePoints, panelDomain, type PanelRow } from "@/lib/client-panel"
import { formatInt, formatPosition, formatShare, formatShortDay } from "@/lib/seo-control"
import type { ClientPanelDays, ClientSearchFigures, ClientSearchItem, ClientStatusRow } from "@/lib/types"

const TREND = {
  up: { label: "Sube", variant: "success" },
  stable: { label: "Estable", variant: "secondary" },
  down: { label: "Baja", variant: "warning" },
  drop_alert: { label: "Caída", variant: "destructive" },
} as const

export function TrendBadge({ item }: { item: ClientSearchItem | null }) {
  const search = item?.search
  if (item?.stale) return <Badge variant="warning" title="La importación de Search Console está parada: la tendencia es de otra fecha">Datos parados</Badge>
  if (!search?.trend) return null
  const { label, variant } = TREND[search.trend]
  return <Badge variant={variant} title="Clics frente al periodo anterior; hasta un 5 % arriba o abajo es estable">{label}</Badge>
}

export function ClientAvatar({ id, name }: { id: number; name: string }) {
  return (
    <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[11px] font-bold text-white"
      style={{ backgroundColor: `hsl(${clientHue(id)} 55% 38%)` }}>{initials(name)}</span>
  )
}

/** Clics (azul) e impresiones (violeta), cada una en su escala: aquí importa la forma. */
function Sparkline({ search }: { search: ClientSearchFigures }) {
  return (
    <svg viewBox="0 -2 300 64" preserveAspectRatio="none" className="h-14 w-full" role="img"
      aria-label={`Clics e impresiones por día del ${formatShortDay(search.start)} al ${formatShortDay(search.as_of)}`}>
      <polyline points={linePoints(search.impressions_series, 300, 60)} fill="none" stroke="#a78bfa" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      <polyline points={linePoints(search.clicks_series, 300, 60)} fill="none" stroke="#3b82f6" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function Figure({ label, value, delta }: { label: string; value: string; delta: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex flex-wrap items-center gap-x-1.5"><span className="mono !text-sm font-medium">{value}</span>{delta}</dd>
    </div>
  )
}

/** Lo que pasa con el trabajo, en una línea: sólo lo que quien mira puede leer. */
function workFacts(row: ClientStatusRow): { text: string; tone?: "bad" | "warn" }[] {
  const facts: { text: string; tone?: "bad" | "warn" }[] = []
  if (row.uptime?.alert === "down") facts.push({ text: "Web caída", tone: "bad" })
  if (row.tasks?.overdue) facts.push({ text: `${row.tasks.overdue} ${row.tasks.overdue === 1 ? "tarea vencida" : "tareas vencidas"}`, tone: "bad" })
  if (row.digest) {
    facts.push(row.digest.state === "late" ? { text: "Resumen atrasado", tone: "bad" }
      : row.digest.state === "due" ? { text: "Toca enviar resumen", tone: "warn" } : { text: "Resumen al día" })
  }
  if (row.month) facts.push({ text: `${row.month.hours.toLocaleString("es-ES")} h este mes` })
  return facts
}

const FACT_TONE = { bad: "text-red-600 dark:text-red-400", warn: "text-amber-600 dark:text-amber-400" }

export function ClientCard({ row, days, pinned, onTogglePin, searchReady }: {
  row: PanelRow
  days: ClientPanelDays
  pinned: boolean
  onTogglePin: () => void
  /** false mientras carga el tráfico (o si falló): no se afirma que falte Search Console. */
  searchReady: boolean
}) {
  const { status, item } = row
  const search = item?.search
  const domain = panelDomain(item)
  const base = `/clients/${status.client_id}`
  return (
    <article aria-label={status.client_name} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <header className="flex items-start gap-2">
        <ClientAvatar id={status.client_id} name={status.client_name} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold"><Link to={base} title={status.client_name} className="hover:underline">{status.client_name}</Link></h3>
          {domain && <p className="truncate text-xs text-muted-foreground" title={domain}>{domain}</p>}
        </div>
        <TrendBadge item={item} />
        <Button type="button" variant="ghost" size="sm" className="-mr-2 -mt-1 px-2" aria-pressed={pinned} onClick={onTogglePin}
          aria-label={`${pinned ? "Quitar de fijados" : "Fijar arriba"}: ${status.client_name}`} title={pinned ? "Quitar de fijados" : "Fijar arriba (sólo para ti)"}>
          {pinned ? <PinOff className="h-4 w-4 text-brand" /> : <Pin className="h-4 w-4 text-muted-foreground" />}
        </Button>
      </header>

      {search ? (
        <>
          <div>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="mono !text-2xl font-bold">{formatInt(search.clicks)}</span>
              <span className="text-xs text-muted-foreground">clics</span>
              <DeltaBadge value={search.clicks_change_pct} suffix=" %" digits={1} />
              <span className="ml-auto text-xs text-muted-foreground">antes {formatInt(search.clicks_previous)}</span>
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {item.stale ? <span className={FACT_TONE.warn}>Sin datos nuevos desde el {formatShortDay(search.as_of)}</span>
                : <>Mejor que el periodo anterior en <strong className="font-semibold text-foreground">{search.better_days}</strong> de {days} días</>}
            </p>
          </div>
          <Sparkline search={search} />
          <dl className="grid grid-cols-3 gap-2">
            <Figure label="Impresiones" value={formatInt(search.impressions)} delta={<DeltaBadge value={search.impressions_change_pct} suffix=" %" digits={0} />} />
            <Figure label="CTR" value={formatShare(search.ctr)} delta={<DeltaBadge value={search.ctr_change} suffix="" digits={2} />} />
            <Figure label="Posición" value={formatPosition(search.position)} delta={<DeltaBadge value={search.position_change} invert suffix="" digits={1} />} />
          </dl>
        </>
      ) : (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
          {!searchReady ? "Sin cifras de Google por ahora." : item?.site_url
            ? "Importando Search Console: las cifras salen tras la próxima pasada diaria."
            : <span>Sin Search Console. <Link to={`${base}?tab=ajustes`} className="text-brand hover:underline">Añadir en Ajustes</Link></span>}
        </div>
      )}

      <footer className="mt-auto space-y-2 border-t border-border pt-3 text-xs">
        <div className="flex items-start gap-2">
          <ClientStatusBadge status={status.status} />
          <p className="min-w-0 flex-1 truncate pt-0.5" title={status.reasons.join(" · ")}>
            {status.reasons[0] ?? <span className="text-muted-foreground">{status.status === "no_data" ? "Sin señales que medir" : "Ninguna señal preocupa"}</span>}
          </p>
          {status.reasons.length > 1 && <span className="shrink-0 pt-0.5 text-muted-foreground">+{status.reasons.length - 1}</span>}
        </div>
        <p className="text-muted-foreground">
          {workFacts(status).map((fact, i) => (
            <span key={fact.text}>{i > 0 && " · "}<span className={fact.tone && FACT_TONE[fact.tone]}>{fact.text}</span></span>
          ))}
        </p>
        <nav aria-label={`Ir a ${status.client_name}`} className="flex flex-wrap gap-x-3 gap-y-1 text-brand">
          <Link to={base} className="hover:underline">Ficha</Link>
          {status.tasks && <Link to={`${base}?tab=tareas`} className="hover:underline">Tareas</Link>}
          <Link to={`${base}?tab=metricas`} className="hover:underline">Métricas</Link>
          {item?.site_url && <Link to={`${base}?tab=control_seo`} className="hover:underline">Control SEO</Link>}
          {item?.site_url && <Link to={`${base}?tab=control_seo&vista=cronograma`} className="hover:underline">Cronograma</Link>}
        </nav>
      </footer>
    </article>
  )
}
