import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Check, Diamond, GanttChartSquare, Trash2, Shuffle } from "lucide-react"
import { projectsApi, usersApi } from "@/lib/api"
import type { PhaseColor, PhaseStatus, PhaseType, ProjectPhase } from "@/lib/types"
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { invalidateProjectChange } from "@/lib/query-keys"
import { addCivilDays } from "@/lib/dates"
import { useBusinessDate } from "@/hooks/use-business-date"
import { DURATION_PRESETS, PHASE_COLORS, previewSpread, shortDay } from "@/lib/roadmap"
import { parseTaskLines, taskSeed } from "@/lib/roadmap-plan"
import { cn, getErrorMessage } from "@/lib/utils"

export interface PhaseDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: number
  clientId?: number | null
  /** Sin fase: crear. Con fase: editar. */
  phase?: ProjectPhase | null
  /** Al crear: con qué tipo se abre y fechas sugeridas. */
  initialType?: PhaseType
  defaultStart?: string | null
  /** Tareas abiertas sin día de la iniciativa (para ofrecer repartirlas). */
  unscheduledOpenTasks?: number
  canWriteTasks?: boolean
  /** Sin permiso de escritura: se ve, no se cambia. */
  readOnly?: boolean
}

const day = (value: string | null | undefined) => (value ? value.slice(0, 10) : "")

export function PhaseDialog(props: PhaseDialogProps) {
  // Montar de nuevo al abrir: el formulario empieza siempre limpio.
  if (!props.open) return null
  return <PhaseDialogForm {...props} />
}

function PhaseDialogForm({
  open, onOpenChange, projectId, clientId, phase, initialType = "standard", defaultStart,
  unscheduledOpenTasks = 0, canWriteTasks = true, readOnly = false,
}: PhaseDialogProps) {
  const queryClient = useQueryClient()
  const today = useBusinessDate()
  const editing = !!phase
  const [type, setType] = useState<PhaseType>(phase?.phase_type === "milestone" ? "milestone" : (phase ? "standard" : initialType))
  const [name, setName] = useState(phase?.name ?? "")
  const [start, setStart] = useState(day(phase?.start_date) || defaultStart || today)
  const [end, setEnd] = useState(day(phase?.due_date) || addCivilDays(defaultStart || today, initialType === "milestone" ? 0 : 11))
  const [color, setColor] = useState<PhaseColor | null>(phase?.color ?? (editing ? null : "blue"))
  const [ownerId, setOwnerId] = useState<number | null>(phase?.owner_id ?? null)
  const [showInWeek, setShowInWeek] = useState(phase?.show_in_week ?? true)
  const [status, setStatus] = useState<PhaseStatus>(phase?.status ?? "pending")
  const [description, setDescription] = useState(phase?.description ?? "")
  const [tasksText, setTasksText] = useState("")
  const [distribute, setDistribute] = useState(true)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const isMilestone = type === "milestone"
  const dueValue = isMilestone ? (end || start) : end
  const startValue = isMilestone ? dueValue : start
  const datesInvalid = !isMilestone && !!start && !!end && end < start
  const { data: users } = useQuery({ queryKey: ["users-all"], queryFn: () => usersApi.listAll(), enabled: open })
  const owners = (users ?? []).filter((u) => u.is_active || u.id === ownerId)
  // Una tarea por línea; "@ana" la asigna y "(2h)" la estima.
  const parsedTasks = useMemo(() => parseTaskLines(tasksText, (users ?? []).filter((u) => u.is_active)), [tasksText, users])
  const titles = parsedTasks.tasks
  // Reparto previsto: lo calcula el servidor (festivos del responsable
  // incluidos); mientras llega, la estimación local sin festivos.
  const wantsSpread = distribute && !isMilestone && titles.length > 0 && !!dueValue && !datesInvalid
  const estimate = useMemo(
    () => (wantsSpread ? previewSpread(startValue || null, dueValue || null, titles.length, today) : []),
    [wantsSpread, startValue, dueValue, titles.length, today],
  )
  const preview = useQuery({
    queryKey: ["projects", "spread-preview", projectId, startValue, dueValue, titles.length, ownerId],
    queryFn: () => projectsApi.spreadPreview(projectId, { count: titles.length, start_date: startValue || null, due_date: dueValue, owner_id: ownerId }),
    enabled: wantsSpread,
    staleTime: 60_000,
  })
  const spread = wantsSpread ? (preview.data && !preview.isError ? preview.data.days : estimate) : []
  const spreadBlocked = wantsSpread && spread.length === 0

  // Al editar fechas: ¿se llevan sus tareas planificadas?
  const datesChanged = editing && (startValue !== day(phase?.start_date) || dueValue !== day(phase?.due_date))
  const [moveTasks, setMoveTasks] = useState(true)

  const done = async (message: string) => {
    await invalidateProjectChange(queryClient, { clientId: clientId ?? undefined })
    toast.success(message)
    onOpenChange(false)
  }

  const save = useMutation({
    mutationFn: async () => {
      const common = {
        name: name.trim(),
        phase_type: type,
        start_date: startValue || null,
        due_date: dueValue || null,
        color,
        owner_id: ownerId,
        show_in_week: showInWeek,
        description: description.trim() || null,
      }
      const seeds = isMilestone ? [] : titles.map(taskSeed)
      if (phase) {
        const saved = await projectsApi.updatePhase(phase.id, { ...common, status, move_tasks: datesChanged && moveTasks && canWriteTasks })
        // Las tareas nuevas, después: así se reparten en las fechas ya guardadas.
        const added = seeds.length ? await projectsApi.addPhaseTasks(phase.id, { tasks: seeds, distribute }) : null
        return { ...saved, tasks_created: added?.created ?? 0, tasks_scheduled: added?.scheduled ?? 0 }
      }
      return projectsApi.createPhase(projectId, { ...common, tasks: seeds, distribute_tasks: distribute })
    },
    onSuccess: (saved) => {
      const kind = isMilestone ? "Hito" : "Iniciativa"
      const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
      if (editing) {
        const moved = saved.tasks_moved ?? 0
        const added = saved.tasks_created ?? 0
        return done(`${kind} guardad${isMilestone ? "o" : "a"}`
          + (moved ? ` · ${plural(moved, "tarea")} movida${moved === 1 ? "" : "s"}` : "")
          + (added ? ` · ${plural(added, "tarea")} nueva${added === 1 ? "" : "s"}` : ""))
      }
      const created = saved.tasks_created ?? 0
      const scheduled = saved.tasks_scheduled ?? 0
      const extra = created ? ` con ${created} tarea${created === 1 ? "" : "s"}${scheduled ? " planificadas en la Semana" : ""}` : ""
      return done(`${kind} cread${isMilestone ? "o" : "a"}${extra}`)
    },
    onError: (error) => {
      // Si se guardó la iniciativa pero fallaron las tareas, que se vea lo guardado.
      if (editing) void invalidateProjectChange(queryClient, { clientId: clientId ?? undefined })
      toast.error(getErrorMessage(error, "No se pudo guardar"))
    },
  })

  const distributeNow = useMutation({
    mutationFn: () => projectsApi.distributePhase(phase!.id),
    onSuccess: (result) => done(result.scheduled
      ? `${result.scheduled} tarea${result.scheduled === 1 ? "" : "s"} repartida${result.scheduled === 1 ? "" : "s"} entre el ${shortDay(result.first_day!)} y el ${shortDay(result.last_day!)}`
      : "No había tareas sin día que repartir"),
    onError: (error) => toast.error(getErrorMessage(error, "No se pudieron repartir las tareas")),
  })

  const remove = useMutation({
    mutationFn: () => projectsApi.deletePhase(phase!.id),
    onSuccess: () => done(isMilestone ? "Hito eliminado" : "Iniciativa eliminada; sus tareas siguen en el proyecto"),
    onError: (error) => toast.error(getErrorMessage(error, "No se pudo eliminar")),
  })

  const canSave = name.trim().length > 0 && !!dueValue && !datesInvalid && !spreadBlocked && !save.isPending

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader>
        <DialogTitle>{readOnly ? phase?.name : editing ? (isMilestone ? "Editar hito" : "Editar iniciativa") : (isMilestone ? "Nuevo hito" : "Nueva iniciativa")}</DialogTitle>
        <p className="text-sm text-muted-foreground">
          {isMilestone ? "Una fecha que hay que cumplir: entrega, lanzamiento, revisión con el cliente…" : "Un bloque de trabajo con inicio y fin. Sale como barra en el Gantt y en la Semana de Tareas."}
        </p>
      </DialogHeader>

      <form
        className="space-y-4"
        onSubmit={(e) => { e.preventDefault(); if (canSave && !readOnly) save.mutate() }}
      >
        <fieldset disabled={readOnly} className="space-y-4">
        <div role="radiogroup" aria-label="Tipo" className="grid grid-cols-2 gap-1 rounded-lg border border-border bg-muted/30 p-1">
          {([["standard", "Iniciativa", GanttChartSquare], ["milestone", "Hito", Diamond]] as const).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={type === value}
              onClick={() => setType(value)}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-md py-1.5 text-sm transition-colors",
                type === value ? "bg-background shadow-sm font-medium" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-4 w-4" /> {label}
            </button>
          ))}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="phase-name">Nombre</Label>
          <Input
            id="phase-name"
            autoFocus
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={isMilestone ? "p. ej. Lanzamiento de la web" : "p. ej. Migración y redirecciones"}
          />
        </div>

        {isMilestone ? (
          <div className="space-y-1.5">
            <Label htmlFor="phase-day">Fecha</Label>
            <Input id="phase-day" type="date" value={end} onChange={(e) => { setEnd(e.target.value); setStart(e.target.value) }} />
          </div>
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="phase-start">Inicio</Label>
                <Input id="phase-start" type="date" value={start} max={end || undefined} onChange={(e) => setStart(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="phase-end">Fin</Label>
                <Input id="phase-end" type="date" value={end} min={start || undefined} aria-invalid={datesInvalid} onChange={(e) => setEnd(e.target.value)} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Duración rápida">
              <span className="text-xs text-muted-foreground">Dura:</span>
              {DURATION_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  className="rounded-full border border-border px-2.5 py-0.5 text-xs hover:bg-muted"
                  onClick={() => setEnd(addCivilDays(start || today, preset.days))}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            {datesInvalid && <p role="alert" className="text-xs text-destructive">El fin va antes del inicio.</p>}
          </div>
        )}

        {datesChanged && canWriteTasks && !readOnly && (
          <label className="flex items-start gap-2 rounded-lg border border-dashed border-border p-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={moveTasks} onChange={(e) => setMoveTasks(e.target.checked)} />
            <span>
              Mover también sus tareas planificadas
              <span className="block text-xs text-muted-foreground">Las de hoy en adelante se desplazan con las fechas; las que queden fuera entran en el nuevo tramo.</span>
            </span>
          </label>
        )}

        <div className="space-y-1.5">
          <span className="text-sm font-medium">Color</span>
          <div role="radiogroup" aria-label="Color" className="flex flex-wrap gap-2">
            {PHASE_COLORS.map((c) => (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={color === c.value}
                aria-label={c.label}
                title={c.label}
                onClick={() => setColor(c.value)}
                className={cn("flex h-7 w-7 items-center justify-center rounded-full ring-offset-2 ring-offset-card transition", color === c.value && "ring-2 ring-foreground")}
                style={{ backgroundColor: c.hex }}
              >
                {color === c.value && <Check className="h-3.5 w-3.5 text-white" />}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="phase-owner">Responsable</Label>
          <Select id="phase-owner" value={ownerId ?? ""} onChange={(e) => setOwnerId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{editing ? "Sin responsable" : "El del proyecto"}</option>
            {owners.map((u) => <option key={u.id} value={u.id}>{u.full_name}{u.is_active ? "" : " (inactivo)"}</option>)}
          </Select>
        </div>

        {!isMilestone && canWriteTasks && !readOnly && (
          <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3">
            <Label htmlFor="phase-tasks">{editing ? "Añadir tareas (una por línea)" : "Tareas (opcional, una por línea)"}</Label>
            <Textarea
              id="phase-tasks"
              rows={4}
              value={tasksText}
              onChange={(e) => setTasksText(e.target.value)}
              placeholder={"Mapa de redirecciones @ana\nSubir las 301 (2h)\nRevisar errores en Search Console"}
            />
            <p className="text-xs text-muted-foreground">
              Opcional en cada línea: <span className="mono">@persona</span> para asignarla y <span className="mono">(2h)</span> o <span className="mono">(30 min)</span> para estimarla.
              {titles.length > 0 && ` ${titles.length} tarea${titles.length === 1 ? "" : "s"}${titles.some((t) => t.who || t.estimated_minutes) ? `: ${titles.filter((t) => t.who).length} con persona, ${titles.filter((t) => t.estimated_minutes).length} con estimación` : ""}.`}
            </p>
            {parsedTasks.warnings.length > 0 && (
              <ul role="status" className="space-y-0.5 text-xs text-amber-600 dark:text-amber-400">
                {parsedTasks.warnings.map((w) => <li key={w}>{w}</li>)}
              </ul>
            )}
            {titles.length > 0 && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={distribute} onChange={(e) => setDistribute(e.target.checked)} />
                <span>
                  Repartirlas por los días laborables de la iniciativa
                  {distribute && spread.length > 0 && (
                    <span className="block text-xs text-muted-foreground">
                      {titles.length === 1 ? `Se planifica el ${shortDay(spread[0])}` : `Del ${shortDay(spread[0])} al ${shortDay(spread[spread.length - 1])}`}, en la Semana de Tareas de quien sea responsable.
                    </span>
                  )}
                  {spreadBlocked && <span role="alert" className="block text-xs text-destructive">{preview.data?.problem ?? "La iniciativa ya ha terminado: cambia sus fechas para repartir las tareas"}. O desmarca el reparto.</span>}
                  {!distribute && <span className="block text-xs text-muted-foreground">Se crean sin día; podrás repartirlas luego.</span>}
                </span>
              </label>
            )}
          </div>
        )}

        <details className="group rounded-lg border border-border/70 px-3 py-2 text-sm">
          <summary className="cursor-pointer select-none text-muted-foreground">Más opciones</summary>
          <div className="mt-3 space-y-3">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={showInWeek} onChange={(e) => setShowInWeek(e.target.checked)} />
              Mostrar en la Semana de Tareas
            </label>
            {editing && (
              <div className="space-y-1.5">
                <Label htmlFor="phase-status">Estado</Label>
                <Select id="phase-status" value={status} onChange={(e) => setStatus(e.target.value as PhaseStatus)}>
                  <option value="pending">Pendiente</option>
                  <option value="in_progress">En curso</option>
                  <option value="completed">Completada</option>
                </Select>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="phase-notes">Notas</Label>
              <Textarea id="phase-notes" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Objetivo, entregable, criterio de hecho…" />
            </div>
          </div>
        </details>

        </fieldset>

        {editing && !readOnly && !isMilestone && unscheduledOpenTasks > 0 && canWriteTasks && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-border p-3 text-sm">
            <span>{unscheduledOpenTasks} tarea{unscheduledOpenTasks === 1 ? "" : "s"} sin día en esta iniciativa.</span>
            <Button type="button" size="sm" variant="outline" isLoading={distributeNow.isPending} onClick={() => distributeNow.mutate()}>
              <Shuffle className="mr-1.5 h-3.5 w-3.5" /> Repartir
            </Button>
          </div>
        )}

        {readOnly ? (
          <div className="flex justify-end pt-2"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cerrar</Button></div>
        ) : <div className="flex items-center justify-between gap-2 pt-2">
          {editing ? (
            <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Eliminar
            </Button>
          ) : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button type="submit" disabled={!canSave} isLoading={save.isPending}>{editing ? "Guardar" : "Crear"}</Button>
          </div>
        </div>}
      </form>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={isMilestone ? "¿Eliminar el hito?" : "¿Eliminar la iniciativa?"}
        description="Sus tareas no se borran: siguen en el proyecto, sin iniciativa."
        confirmLabel="Eliminar"
        onConfirm={() => remove.mutate()}
      />
    </Dialog>
  )
}
