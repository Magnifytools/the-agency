import { useMemo, useRef, useState } from "react"
import { addDays, differenceInDays, max as dateMax, min as dateMin } from "date-fns"
import type { ProjectPhase } from "@/lib/types"
import { Button } from "@/components/ui/button"
import { calculateConfig, dateToX, type ZoomLevel } from "@/components/gantt/gantt-utils"
import { GanttHeader } from "@/components/gantt/gantt-header"
import { GanttTodayMarker } from "@/components/gantt/gantt-today-marker"
import { addCivilDays, formatCivilDate, parseCivilDate } from "@/lib/dates"
import { phaseHex } from "@/lib/roadmap"
import { cn } from "@/lib/utils"
import { CheckCircle2 } from "lucide-react"

type DragMode = "move" | "start" | "end"
interface DragState { id: number; mode: DragMode; originX: number; delta: number; moved: boolean }

export interface RoadmapProgress { done: number; total: number }

interface Props {
  phases: ProjectPhase[]
  projectStart?: string | null
  projectEnd?: string | null
  progress?: Record<number, RoadmapProgress>
  canWrite: boolean
  onEdit: (phase: ProjectPhase) => void
  onDatesChange: (phase: ProjectPhase, start: string, due: string) => void
}

const ZOOMS: { value: ZoomLevel; label: string }[] = [
  { value: "week", label: "Semanas" },
  { value: "month", label: "Meses" },
  { value: "quarter", label: "Trimestres" },
]
const LABEL_WIDTH = 220
const day = (value: string | null | undefined) => (value ? value.slice(0, 10) : null)
const fmt = (value: string) => formatCivilDate(value, { day: "numeric", month: "short" })

/** Gantt de la hoja de ruta: arrastrar la barra la mueve; los bordes, cambian inicio o fin. */
export function RoadmapTimeline({ phases, projectStart, projectEnd, progress = {}, canWrite, onEdit, onDatesChange }: Props) {
  const [zoom, setZoom] = useState<ZoomLevel>("month")
  const [drag, setDrag] = useState<DragState | null>(null)
  const dragRef = useRef<DragState | null>(null)

  const dated = phases.filter((p) => p.due_date || p.start_date)
  const undated = phases.filter((p) => !p.due_date && !p.start_date)

  const config = useMemo(() => {
    const points = [
      ...dated.flatMap((p) => [day(p.start_date), day(p.due_date)]),
      day(projectStart), day(projectEnd),
    ].filter((v): v is string => !!v).map(parseCivilDate)
    const today = new Date()
    const start = points.length ? dateMin([...points, today]) : null
    const end = points.length ? dateMax([...points, today]) : null
    return calculateConfig(start, end, zoom)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(dated.map((p) => [p.start_date, p.due_date])), projectStart, projectEnd, zoom])

  const shifted = (phase: ProjectPhase, state: DragState | null = drag): { start: string; due: string } => {
    const due = day(phase.due_date) ?? day(phase.start_date)!
    const start = day(phase.start_date) ?? due
    if (!state || state.id !== phase.id || state.delta === 0) return { start, due }
    if (state.mode === "move" || phase.phase_type === "milestone") {
      return { start: addCivilDays(start, state.delta), due: addCivilDays(due, state.delta) }
    }
    if (state.mode === "start") {
      const next = addCivilDays(start, state.delta)
      return { start: next > due ? due : next, due }
    }
    const next = addCivilDays(due, state.delta)
    return { start, due: next < start ? start : next }
  }

  const begin = (phase: ProjectPhase, mode: DragMode) => (e: React.PointerEvent) => {
    if (!canWrite || e.button !== 0) return
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    const state = { id: phase.id, mode, originX: e.clientX, delta: 0, moved: false }
    dragRef.current = state
    setDrag(state)
  }
  const move = (e: React.PointerEvent) => {
    const current = dragRef.current
    if (!current) return
    const delta = Math.round((e.clientX - current.originX) / config.dayWidth)
    const moved = current.moved || Math.abs(e.clientX - current.originX) > 3
    if (delta !== current.delta || moved !== current.moved) {
      const next = { ...current, delta, moved }
      dragRef.current = next
      setDrag(next)
    }
  }
  const end = (phase: ProjectPhase) => () => {
    const current = dragRef.current
    dragRef.current = null
    if (!current) return
    const { start, due } = shifted(phase, current)
    setDrag(null)
    if (!current.moved) onEdit(phase)
    else if (current.delta !== 0) onDatesChange(phase, start, due)
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {canWrite ? "Arrastra una barra para moverla y sus bordes para cambiar inicio o fin. Clic para editar." : "Clic en una fila para ver el detalle."}
        </p>
        <div className="flex gap-1" role="group" aria-label="Escala">
          {ZOOMS.map((z) => (
            <Button key={z.value} type="button" size="sm" variant={zoom === z.value ? "default" : "outline"} className="h-7 px-2 text-xs" aria-pressed={zoom === z.value} onClick={() => setZoom(z.value)}>
              {z.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="relative overflow-hidden rounded-xl border border-border bg-card">
        <div className="overflow-x-auto">
          <div style={{ minWidth: LABEL_WIDTH + config.totalWidth }} className="relative">
            <div className="flex">
              <div className="sticky left-0 z-30 flex items-end border-r border-border bg-card px-3 pb-1" style={{ width: LABEL_WIDTH, minWidth: LABEL_WIDTH }}>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Iniciativas e hitos</span>
              </div>
              <div className="flex-1"><GanttHeader config={config} /></div>
            </div>
            <GanttTodayMarker config={config} />

            {dated.map((phase) => {
              const { start, due } = shifted(phase)
              const isMilestone = phase.phase_type === "milestone"
              const color = phaseHex(phase.color, phase.status)
              const left = dateToX(parseCivilDate(start), config)
              const width = Math.max((differenceInDays(addDays(parseCivilDate(due), 1), parseCivilDate(start))) * config.dayWidth, 8)
              const stats = progress[phase.id]
              const completed = phase.status === "completed"
              const dragging = drag?.id === phase.id && drag.moved
              const range = isMilestone ? fmt(due) : `${fmt(start)} – ${fmt(due)}`
              return (
                <div key={phase.id} className="group flex border-b border-border/30 hover:bg-muted/30">
                  <button
                    type="button"
                    onClick={() => onEdit(phase)}
                    className="sticky left-0 z-20 flex min-w-0 items-center gap-2 border-r border-border bg-card px-3 py-2 text-left group-hover:bg-muted/30"
                    style={{ width: LABEL_WIDTH, minWidth: LABEL_WIDTH }}
                    aria-label={`${isMilestone ? "Hito" : "Iniciativa"} ${phase.name}, ${range}`}
                  >
                    {isMilestone
                      ? <span className="h-2.5 w-2.5 shrink-0 rotate-45" style={{ backgroundColor: color }} />
                      : <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />}
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate text-xs font-medium", completed && "text-muted-foreground line-through")}>{phase.name}</span>
                      <span className="block truncate text-[10px] text-muted-foreground">
                        {range}{phase.owner_name ? ` · ${phase.owner_name}` : ""}{stats?.total ? ` · ${stats.done}/${stats.total}` : ""}
                      </span>
                    </span>
                    {completed && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-green-500" />}
                  </button>
                  <div className="relative flex-1" style={{ height: 40 }}>
                    {isMilestone ? (
                      <div
                        role="presentation"
                        title={`${phase.name}: ${range}`}
                        onPointerDown={begin(phase, "move")}
                        onPointerMove={move}
                        onPointerUp={end(phase)}
                        onPointerCancel={() => { dragRef.current = null; setDrag(null) }}
                        className={cn("absolute top-1/2 h-4 w-4 -translate-y-1/2 rotate-45 shadow-sm", canWrite ? "cursor-grab active:cursor-grabbing" : "cursor-pointer")}
                        style={{ left: left + config.dayWidth / 2 - 8, backgroundColor: color, opacity: completed ? 0.5 : 1 }}
                      />
                    ) : (
                      <div
                        role="presentation"
                        title={`${phase.name}: ${range}`}
                        onPointerDown={begin(phase, "move")}
                        onPointerMove={move}
                        onPointerUp={end(phase)}
                        onPointerCancel={() => { dragRef.current = null; setDrag(null) }}
                        className={cn(
                          "absolute top-1/2 flex h-6 -translate-y-1/2 items-center overflow-hidden rounded-md px-2 text-[11px] font-medium text-white shadow-sm",
                          canWrite ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
                          dragging && "ring-2 ring-foreground/40",
                        )}
                        style={{ left, width, backgroundColor: color, opacity: completed ? 0.5 : 0.9 }}
                      >
                        {stats?.total ? (
                          <span className="absolute inset-y-0 left-0 bg-black/15" style={{ width: `${(stats.done / stats.total) * 100}%` }} />
                        ) : null}
                        <span className="relative truncate">{dragging ? range : phase.name}</span>
                        {canWrite && (
                          <>
                            <span
                              aria-hidden
                              onPointerDown={begin(phase, "start")}
                              onPointerMove={move}
                              onPointerUp={end(phase)}
                              className="absolute inset-y-0 left-0 w-2 cursor-ew-resize hover:bg-white/30"
                            />
                            <span
                              aria-hidden
                              onPointerDown={begin(phase, "end")}
                              onPointerMove={move}
                              onPointerUp={end(phase)}
                              className="absolute inset-y-0 right-0 w-2 cursor-ew-resize hover:bg-white/30"
                            />
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {undated.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Sin fechas:</span>
          {undated.map((phase) => (
            <button key={phase.id} type="button" onClick={() => onEdit(phase)} className="rounded-full border border-dashed border-border px-2 py-0.5 hover:bg-muted">
              {phase.name} · poner fechas
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
