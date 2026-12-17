import { useState } from "react"
import { Link } from "react-router-dom"
import { ChevronDown, ChevronLeft, ChevronRight, Map as MapIcon } from "lucide-react"
import type { RoadmapItem } from "@/lib/types"
import { phaseHex, weekSpan } from "@/lib/roadmap"
import { formatCivilDate } from "@/lib/dates"
import { cn } from "@/lib/utils"

const HIDDEN_KEY = "agency.week.roadmap.hidden"

function readHidden() {
  try { return localStorage.getItem(HIDDEN_KEY) === "1" } catch { return false }
}

interface Props {
  items: RoadmapItem[]
  monday: string
  /** Móvil: lista en vez de barras sobre los 5 días. */
  compact?: boolean
}

const fmt = (value: string) => formatCivilDate(value, { day: "numeric", month: "short" })

/** Iniciativas (barras) e hitos (rombos) de todos los proyectos sobre los días de la Semana. */
export function WeekRoadmapStrip({ items, monday, compact = false }: Props) {
  const [hidden, setHidden] = useState(readHidden)
  const placed = items
    .map((item) => ({ item, span: weekSpan(item.start_date, item.due_date, monday) }))
    .filter((row): row is { item: RoadmapItem; span: NonNullable<ReturnType<typeof weekSpan>> } => row.span !== null)

  if (placed.length === 0) return null

  const toggle = () => {
    const next = !hidden
    setHidden(next)
    try { localStorage.setItem(HIDDEN_KEY, next ? "1" : "0") } catch { /* sin almacenamiento: sólo esta vez */ }
  }

  return (
    <section aria-label="Hoja de ruta de la semana" className="rounded-lg border border-border/60 bg-muted/10 p-2">
      <button type="button" onClick={toggle} aria-expanded={!hidden} className="flex w-full items-center gap-2 px-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground">
        <MapIcon className="h-3.5 w-3.5" />
        Hoja de ruta · {placed.length} {placed.length === 1 ? "iniciativa o hito" : "iniciativas e hitos"}
        <ChevronDown className={cn("ml-auto h-3.5 w-3.5 transition-transform", !hidden && "rotate-180")} />
      </button>

      {!hidden && (compact ? (
        <ul className="mt-2 space-y-1">
          {placed.map(({ item }) => (
            <li key={item.id}>
              <RoadmapChip item={item} label={item.phase_type === "milestone" ? fmt(item.due_date) : `${fmt(item.start_date)} – ${fmt(item.due_date)}`} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-2 grid grid-cols-5 gap-x-2 gap-y-1">
          {placed.map(({ item, span }) => (
            <div key={item.id} style={{ gridColumn: `${span.col + 1} / span ${span.span}` }} className="min-w-0">
              <RoadmapChip item={item} continuesBefore={span.before} continuesAfter={span.after} />
            </div>
          ))}
        </div>
      ))}
    </section>
  )
}

function RoadmapChip({ item, label, continuesBefore, continuesAfter }: { item: RoadmapItem; label?: string; continuesBefore?: boolean; continuesAfter?: boolean }) {
  const color = phaseHex(item.color, item.status)
  const milestone = item.phase_type === "milestone"
  const done = item.status === "completed"
  const who = [item.client_name ?? item.project_name, item.owner_name].filter(Boolean).join(" · ")
  const tasks = item.total_tasks ? ` · ${item.total_tasks - item.open_tasks}/${item.total_tasks} tareas` : ""
  const title = `${milestone ? "Hito" : "Iniciativa"}: ${item.name} — ${item.project_name}${item.client_name ? ` (${item.client_name})` : ""}. ${milestone ? fmt(item.due_date) : `${fmt(item.start_date)} – ${fmt(item.due_date)}`}${tasks}`
  return (
    <Link
      to={`/projects/${item.project_id}`}
      title={title}
      aria-label={title}
      className={cn(
        "flex items-center gap-1.5 truncate border px-2 py-1 text-[11px] leading-tight transition-shadow hover:shadow-sm",
        milestone ? "rounded-md bg-background" : "text-white",
        !milestone && (continuesBefore ? "rounded-l-none" : "rounded-l-md"),
        !milestone && (continuesAfter ? "rounded-r-none" : "rounded-r-md"),
        done && "opacity-50",
      )}
      style={milestone ? { borderColor: color } : { backgroundColor: color, borderColor: color }}
    >
      {continuesBefore && <ChevronLeft className="h-3 w-3 shrink-0 opacity-80" />}
      {milestone && <span className="h-2 w-2 shrink-0 rotate-45" style={{ backgroundColor: color }} />}
      <span className={cn("truncate font-medium", done && "line-through")}>{item.name}</span>
      {who && <span className={cn("truncate", milestone ? "text-muted-foreground" : "opacity-80")}>· {who}</span>}
      {label && <span className={cn("ml-auto shrink-0", milestone ? "text-muted-foreground" : "opacity-80")}>{label}</span>}
      {continuesAfter && <ChevronRight className="ml-auto h-3 w-3 shrink-0 opacity-80" />}
    </Link>
  )
}
