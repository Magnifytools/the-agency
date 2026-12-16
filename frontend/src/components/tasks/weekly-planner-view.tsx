import { useMemo, useState, useEffect } from "react"
import {
  DndContext,
  DragOverlay,
  useDroppable,
  useDraggable,
  closestCenter,
  type DragEndEvent,
  type DragStartEvent,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core"
import type { RoadmapItem, Task } from "@/lib/types"
import { WeekRoadmapStrip } from "./week-roadmap-strip"
import { Button } from "@/components/ui/button"
import { ChevronLeft, ChevronRight, ChevronDown, Pencil, Eye, Clock, Repeat } from "lucide-react"
import { cn } from "@/lib/utils"
import { addCivilDays, businessDateString, formatCivilDate, parseCivilDate } from "@/lib/dates"

interface Props {
  tasks: Task[]
  weekOffset: number
  onWeekOffsetChange: (offset: number) => void
  onScheduleChange: (taskId: number, date: string | null) => void
  onOpenEdit: (task: Task) => void
  canWrite?: boolean
  /** Aviso bajo "Sin planificar" cuando la lista viene recortada. */
  unscheduledNote?: string
  /** Iniciativas e hitos de los proyectos que tocan la semana (hoja de ruta). */
  roadmap?: RoadmapItem[]
}

const DAY_NAMES = ["Lun", "Mar", "Mié", "Jue", "Vie"]

const priorityColors: Record<string, string> = {
  urgent: "border-l-red-500",
  high: "border-l-orange-400",
  medium: "border-l-blue-400",
  low: "border-l-slate-300",
}

function getWeekDates(offset: number): { dates: string[]; label: string } {
  const today = businessDateString()
  const day = parseCivilDate(today).getDay()
  // Monday = 1, Sunday = 0 → adjust so Monday is start
  const mondayOffset = day === 0 ? -6 : 1 - day
  const monday = addCivilDays(today, mondayOffset + offset * 7)

  const dates = Array.from({ length: 5 }, (_, index) => addCivilDays(monday, index))

  const friday = addCivilDays(monday, 4)
  const label = `${formatCivilDate(monday, { day: "numeric", month: "short" })} – ${formatCivilDate(friday, { day: "numeric", month: "short", year: "numeric" })}`

  return { dates, label }
}

function formatDay(dateStr: string): string {
  return `${parseCivilDate(dateStr).getDate()}`
}

// ─── Droppable Column ─────────────────────────────────────────
function DroppableColumn({
  id,
  label,
  sublabel,
  children,
  isToday,
}: {
  id: string
  label: string
  sublabel?: string
  children: React.ReactNode
  isToday?: boolean
}) {
  const { setNodeRef, isOver } = useDroppable({ id })
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "flex flex-col min-h-[200px] rounded-lg border p-2 transition-colors",
        isOver ? "bg-primary/5 border-primary/40" : "bg-muted/20 border-border/60",
        isToday && "ring-2 ring-primary/30",
      )}
    >
      <div className="text-center mb-2">
        <div className={cn("text-sm font-medium", isToday && "text-primary")}>{label}</div>
        {sublabel && <div className="text-xs text-muted-foreground">{sublabel}</div>}
      </div>
      <div className="flex-1 space-y-1.5 min-h-[60px]">{children}</div>
    </div>
  )
}

// ─── Droppable Accordion Day ──────────────────────────────────
function DroppableAccordionDay({
  id,
  dayName,
  dateStr,
  isToday,
  isOpen,
  onToggle,
  taskCount,
  children,
}: {
  id: string
  dayName: string
  dateStr: string
  isToday: boolean
  isOpen: boolean
  onToggle: () => void
  taskCount: number
  children: React.ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({ id })
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "rounded-lg border transition-colors",
        isOver ? "bg-primary/5 border-primary/40" : "bg-muted/20 border-border/60",
        isToday && "ring-2 ring-primary/30",
      )}
    >
      <button
        onClick={onToggle}
        className="w-full flex items-center justify-between p-3 text-left"
      >
        <div className="flex items-center gap-2">
          <span className={cn("font-medium", isToday && "text-primary")}>{dayName}</span>
          <span className="text-xs text-muted-foreground">{formatDay(dateStr)}</span>
          {taskCount > 0 && (
            <span className="bg-muted text-muted-foreground text-xs rounded-full px-2 py-0.5">{taskCount}</span>
          )}
        </div>
        <ChevronDown className={cn("h-4 w-4 transition-transform text-muted-foreground", isOpen && "rotate-180")} />
      </button>
      {isOpen && (
        <div className="px-3 pb-3 space-y-1.5 min-h-[40px]">
          {children}
          {taskCount === 0 && (
            <p className="text-xs text-muted-foreground text-center py-2">Sin tareas</p>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Draggable Task Card ──────────────────────────────────────
function DraggableTaskCard({
  task,
  onOpenEdit,
  canWrite,
}: {
  task: Task
  onOpenEdit: (task: Task) => void
  canWrite: boolean
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `task-${task.id}`,
    data: { task },
    disabled: !canWrite,
  })

  const style: React.CSSProperties = transform
    ? {
        transform: `translate(${transform.x}px, ${transform.y}px)`,
        transition: isDragging ? undefined : 'transform 150ms ease',
      }
    : {}

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...(canWrite ? attributes : {})}
      {...(canWrite ? listeners : {})}
      className={cn(
        "bg-background border rounded-md p-2",
        canWrite && "cursor-grab active:cursor-grabbing",
        "border-l-4 shadow-sm hover:shadow-md transition-shadow text-xs",
        priorityColors[task.priority] || "border-l-slate-300",
        isDragging && "opacity-0 pointer-events-none",
      )}
    >
      <div className="flex items-start justify-between gap-1">
        <span className="font-medium leading-tight line-clamp-2 flex-1 inline-flex items-center gap-1">
          {task.recurring_parent_id && <Repeat className="w-3 h-3 text-muted-foreground shrink-0" />}
          {task.title}
        </span>
        <button aria-label={`${canWrite ? "Editar" : "Ver"} tarea ${task.title}`}
          onClick={(e) => {
            e.stopPropagation()
            onOpenEdit(task)
          }}
          className="text-muted-foreground hover:text-foreground shrink-0 mt-0.5"
        >
          {canWrite ? <Pencil className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
        </button>
      </div>
      <div className="flex items-center gap-1.5 mt-1 text-muted-foreground">
        {task.client_name && (
          <span className="truncate max-w-[100px]">{task.client_name}</span>
        )}
        {task.estimated_minutes && (
          <span className="flex items-center gap-0.5 shrink-0">
            <Clock className="w-3 h-3" />
            {task.estimated_minutes}m
          </span>
        )}
      </div>
      {task.assigned_user_name && (
        <div className="text-muted-foreground mt-0.5 truncate">{task.assigned_user_name}</div>
      )}
    </div>
  )
}

// Overlay card for drag preview
function TaskCardOverlay({ task }: { task: Task }) {
  return (
    <div
      className={cn(
        "bg-background border rounded-md p-2 border-l-4 shadow-lg text-xs w-[200px]",
        priorityColors[task.priority] || "border-l-slate-300",
      )}
    >
      <span className="font-medium leading-tight line-clamp-2">{task.title}</span>
      {task.client_name && (
        <div className="text-muted-foreground mt-1 truncate">{task.client_name}</div>
      )}
    </div>
  )
}

// ─── Main Component ───────────────────────────────────────────
export function WeeklyPlannerView({ tasks, weekOffset, onWeekOffsetChange, onScheduleChange, onOpenEdit, canWrite = true, unscheduledNote, roadmap = [] }: Props) {
  const [activeTask, setActiveTask] = useState<Task | null>(null)
  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches)
  const [openDays, setOpenDays] = useState<Set<string>>(new Set())

  useEffect(() => {
    const mql = window.matchMedia("(max-width: 639px)")
    const handler = (e: MediaQueryListEvent | MediaQueryList) => setIsMobile(e.matches)
    mql.addEventListener("change", handler)
    return () => mql.removeEventListener("change", handler)
  }, [])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
  )

  const { dates, label } = useMemo(() => getWeekDates(weekOffset), [weekOffset])
  const today = businessDateString()

  useEffect(() => {
    if (isMobile && dates.includes(today)) {
      const frame = requestAnimationFrame(() => setOpenDays(new Set([today])))
      return () => cancelAnimationFrame(frame)
    }
  }, [isMobile, today, dates])

  const toggleDay = (dateStr: string) => {
    setOpenDays((prev) => {
      const next = new Set(prev)
      if (next.has(dateStr)) next.delete(dateStr)
      else next.add(dateStr)
      return next
    })
  }

  // Group tasks by scheduled_date
  const tasksByDate = useMemo(() => {
    const map: Record<string, Task[]> = {}
    for (const d of dates) map[d] = []
    map["unscheduled"] = []

    for (const task of tasks) {
      if (task.status === "completed") continue
      if (task.scheduled_date && map[task.scheduled_date]) {
        map[task.scheduled_date].push(task)
      } else if (!task.scheduled_date && (task.status === "pending" || task.status === "backlog")) {
        map["unscheduled"].push(task)
      }
    }
    return map
  }, [tasks, dates])

  const handleDragStart = (event: DragStartEvent) => {
    const task = (event.active.data.current as { task: Task })?.task
    if (task) setActiveTask(task)
  }

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveTask(null)
    const { active, over } = event
    if (!over) return

    const taskId = Number(String(active.id).replace("task-", ""))
    const targetId = String(over.id)

    let newDate: string | null = null
    if (targetId === "unscheduled") {
      newDate = null
    } else if (String(targetId).startsWith("day-")) {
      newDate = String(targetId).replace("day-", "")
    } else {
      return
    }

    // No-op if task is already in the target
    const task = tasks.find((t) => t.id === taskId)
    if (task) {
      const currentDate = task.scheduled_date || null
      if (currentDate === newDate) return
    }

    onScheduleChange(taskId, newDate)
  }

  return (
    <div className="space-y-4">
      {/* Week navigation */}
      <div className="flex items-center justify-between">
        <Button variant="outline" size="sm" onClick={() => onWeekOffsetChange(weekOffset - 1)}>
          <ChevronLeft className="w-4 h-4" />
        </Button>
        <div className="text-center">
          <span className="font-medium">{label}</span>
          {weekOffset !== 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="ml-2 text-xs"
              onClick={() => onWeekOffsetChange(0)}
            >
              Hoy
            </Button>
          )}
        </div>
        <Button variant="outline" size="sm" onClick={() => onWeekOffsetChange(weekOffset + 1)}>
          <ChevronRight className="w-4 h-4" />
        </Button>
      </div>

      <WeekRoadmapStrip items={roadmap} monday={dates[0]} compact={isMobile} />

      <DndContext
        sensors={canWrite ? sensors : []}
        collisionDetection={closestCenter}
        onDragStart={canWrite ? handleDragStart : undefined}
        onDragEnd={canWrite ? handleDragEnd : undefined}
        onDragCancel={() => setActiveTask(null)}
      >
        {/* Mobile: accordion layout */}
        {isMobile ? (
          <div className="space-y-2">
            {dates.map((dateStr, i) => (
              <DroppableAccordionDay
                key={dateStr}
                id={`day-${dateStr}`}
                dayName={DAY_NAMES[i]}
                dateStr={dateStr}
                isToday={dateStr === today}
                isOpen={openDays.has(dateStr)}
                onToggle={() => toggleDay(dateStr)}
                taskCount={(tasksByDate[dateStr] || []).length}
              >
                {(tasksByDate[dateStr] || []).map((task) => (
                  <DraggableTaskCard key={task.id} task={task} onOpenEdit={onOpenEdit} canWrite={canWrite} />
                ))}
              </DroppableAccordionDay>
            ))}
          </div>
        ) : (
          /* Desktop: 5-column grid */
          <div className="grid grid-cols-5 gap-2">
            {dates.map((dateStr, i) => (
              <DroppableColumn
                key={dateStr}
                id={`day-${dateStr}`}
                label={DAY_NAMES[i]}
                sublabel={formatDay(dateStr)}
                isToday={dateStr === today}
              >
                {(tasksByDate[dateStr] || []).map((task) => (
                  <DraggableTaskCard key={task.id} task={task} onOpenEdit={onOpenEdit} canWrite={canWrite} />
                ))}
              </DroppableColumn>
            ))}
          </div>
        )}

        {/* Unscheduled section */}
        <DroppableColumn id="unscheduled" label="Sin planificar" sublabel={unscheduledNote}>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-1.5">
            {(tasksByDate["unscheduled"] || []).map((task) => (
              <DraggableTaskCard key={task.id} task={task} onOpenEdit={onOpenEdit} canWrite={canWrite} />
            ))}
          </div>
          {(tasksByDate["unscheduled"] || []).length === 0 && (
            <p className="text-xs text-muted-foreground text-center py-4">
              No hay tareas sin planificar
            </p>
          )}
        </DroppableColumn>

        <DragOverlay dropAnimation={null}>
          {activeTask ? <TaskCardOverlay task={activeTask} /> : null}
        </DragOverlay>
      </DndContext>
    </div>
  )
}
