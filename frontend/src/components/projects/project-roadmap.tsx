import { useMemo, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { ClipboardPaste, Diamond, GanttChartSquare, Map as MapIcon } from "lucide-react"
import type { PhaseType, Project, ProjectPhase } from "@/lib/types"
import type { ProjectTasksResponse } from "@/lib/project-work"
import { projectsApi } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { invalidateProjectChange } from "@/lib/query-keys"
import { getErrorMessage } from "@/lib/utils"
import { PhaseDialog } from "./phase-dialog"
import { PastePlanDialog } from "./paste-plan-dialog"
import { RoadmapTimeline, type RoadmapProgress } from "./roadmap-timeline"

interface Props {
  project: Project
  tasksData?: ProjectTasksResponse | null
  canWrite: boolean
  canWriteTasks: boolean
}

type DialogState = { phase: ProjectPhase | null; type: PhaseType } | null

/** Hoja de ruta del proyecto: iniciativas (barras) e hitos (rombos), en un Gantt editable. */
export function ProjectRoadmap({ project, tasksData, canWrite, canWriteTasks }: Props) {
  const queryClient = useQueryClient()
  const [dialog, setDialog] = useState<DialogState>(null)
  const [pastePlan, setPastePlan] = useState(false)
  const phases = useMemo(
    () => [...(project.phases ?? [])].sort((a, b) =>
      (a.start_date ?? a.due_date ?? "9999").localeCompare(b.start_date ?? b.due_date ?? "9999") || a.order_index - b.order_index),
    [project.phases],
  )

  const { progress, unscheduled } = useMemo(() => {
    const progress: Record<number, RoadmapProgress> = {}
    const unscheduled: Record<number, number> = {}
    for (const group of tasksData?.phases ?? []) {
      const tasks = group.tasks.filter((t) => !t.is_recurring)
      progress[group.phase.id] = { done: tasks.filter((t) => t.status === "completed").length, total: tasks.length }
      unscheduled[group.phase.id] = tasks.filter((t) => t.status !== "completed" && t.status !== "waiting" && !t.scheduled_date).length
    }
    return { progress, unscheduled }
  }, [tasksData])

  const moveDates = useMutation({
    mutationFn: ({ phase, start, due }: { phase: ProjectPhase; start: string; due: string }) =>
      projectsApi.updatePhase(phase.id, { start_date: start, due_date: due, move_tasks: canWriteTasks }),
    onSuccess: async (saved, { phase }) => {
      await invalidateProjectChange(queryClient, { clientId: project.client_id })
      const moved = saved.tasks_moved ?? 0
      toast.success(`Fechas de «${phase.name}» actualizadas${moved ? ` · ${moved} tarea${moved === 1 ? "" : "s"} movida${moved === 1 ? "" : "s"} con ella` : ""}`)
    },
    onError: (error) => toast.error(getErrorMessage(error, "No se pudieron cambiar las fechas")),
  })

  // Lo que se ve mientras se guarda: la barra queda donde se soltó.
  const shown = moveDates.isPending && moveDates.variables
    ? phases.map((p) => p.id === moveDates.variables!.phase.id
      ? { ...p, start_date: moveDates.variables!.start, due_date: moveDates.variables!.due }
      : p)
    : phases

  const defaultStart = project.start_date?.slice(0, 10) ?? null

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-base"><MapIcon className="h-4 w-4" /> Hoja de ruta</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">Iniciativas e hitos del proyecto. Salen también en Tareas → Semana.</p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setPastePlan(true)} title="Escribe o pega el plan en texto y se crea todo de una vez">
              <ClipboardPaste className="mr-1.5 h-3.5 w-3.5" /> Pegar plan
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDialog({ phase: null, type: "standard" })}>
              <GanttChartSquare className="mr-1.5 h-3.5 w-3.5" /> Iniciativa
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDialog({ phase: null, type: "milestone" })}>
              <Diamond className="mr-1.5 h-3.5 w-3.5" /> Hito
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent>
        {phases.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-6 text-center">
            <p className="text-sm font-medium">Todavía no hay hoja de ruta</p>
            <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
              Añade las <strong>iniciativas</strong> (bloques de trabajo con inicio y fin) y los <strong>hitos</strong> (fechas que hay que cumplir).
              Puedes escribir sus tareas y repartirlas solas por las semanas que dura cada iniciativa,
              o <strong>pegar el plan entero</strong> en texto.
            </p>
            {canWrite && (
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button size="sm" onClick={() => setPastePlan(true)}>
                  <ClipboardPaste className="mr-1.5 h-3.5 w-3.5" /> Pegar plan
                </Button>
                <Button size="sm" variant="outline" onClick={() => setDialog({ phase: null, type: "standard" })}>
                  <GanttChartSquare className="mr-1.5 h-3.5 w-3.5" /> Añadir iniciativa
                </Button>
                <Button size="sm" variant="outline" onClick={() => setDialog({ phase: null, type: "milestone" })}>
                  <Diamond className="mr-1.5 h-3.5 w-3.5" /> Añadir hito
                </Button>
              </div>
            )}
          </div>
        ) : (
          <RoadmapTimeline
            phases={shown}
            projectStart={project.start_date}
            projectEnd={project.target_end_date}
            progress={progress}
            canWrite={canWrite && !moveDates.isPending}
            onEdit={(phase) => setDialog({ phase, type: phase.phase_type === "milestone" ? "milestone" : "standard" })}
            onDatesChange={(phase, start, due) => moveDates.mutate({ phase, start, due })}
          />
        )}
      </CardContent>

      <PhaseDialog
        open={dialog !== null && (canWrite || dialog.phase !== null)}
        onOpenChange={(open) => !open && setDialog(null)}
        projectId={project.id}
        clientId={project.client_id}
        phase={dialog?.phase ?? null}
        initialType={dialog?.type}
        defaultStart={defaultStart}
        unscheduledOpenTasks={dialog?.phase ? unscheduled[dialog.phase.id] ?? 0 : 0}
        canWriteTasks={canWriteTasks}
        readOnly={!canWrite}
      />
      <PastePlanDialog
        open={pastePlan && canWrite}
        onOpenChange={setPastePlan}
        projectId={project.id}
        clientId={project.client_id}
        projectStart={project.start_date}
        phases={phases}
        canWriteTasks={canWriteTasks}
      />
    </Card>
  )
}
