import { useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Diamond, ClipboardPaste } from "lucide-react"
import { projectsApi, usersApi } from "@/lib/api"
import type { PhaseCreateInput, ProjectPhase } from "@/lib/types"
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { invalidateProjectChange } from "@/lib/query-keys"
import { addCivilDays } from "@/lib/dates"
import { useBusinessDate } from "@/hooks/use-business-date"
import { phaseHex, shortDay } from "@/lib/roadmap"
import { nextWorkingDay, parsePlan, taskSeed, type PlanItem } from "@/lib/roadmap-plan"
import { getErrorMessage } from "@/lib/utils"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: number
  clientId?: number | null
  projectStart?: string | null
  /** Para empezar, por defecto, al acabar lo que ya hay. */
  phases?: ProjectPhase[]
  canWriteTasks: boolean
}

const EXAMPLE = `Auditoría técnica (2 semanas) @ana
- Crawl completo (2h)
- Revisar Core Web Vitals @nacho
Migración (15 ene – 15 feb)
- Mapa de redirecciones
- Subir las 301
◆ Lanzamiento 20 feb`

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function PastePlanDialog(props: Props) {
  if (!props.open) return null
  return <PastePlanForm {...props} />
}

function PastePlanForm({ open, onOpenChange, projectId, clientId, projectStart, phases = [], canWriteTasks }: Props) {
  const queryClient = useQueryClient()
  const today = useBusinessDate()
  const firstFree = useMemo(() => {
    const lastDue = phases.reduce<string | null>((max, p) => {
      const due = p.due_date?.slice(0, 10) ?? null
      return due && (!max || due > max) ? due : max
    }, null)
    const candidates = [today, projectStart?.slice(0, 10) ?? today, lastDue ? addCivilDays(lastDue, 1) : today]
    return nextWorkingDay(candidates.sort().at(-1)!)
  }, [phases, projectStart, today])

  const [text, setText] = useState("")
  const [start, setStart] = useState(firstFree)
  const [distribute, setDistribute] = useState(true)

  const { data: users = [] } = useQuery({ queryKey: ["users-all"], queryFn: () => usersApi.listAll(), enabled: open })
  const people = useMemo(() => users.filter((u) => u.is_active), [users])
  const plan = useMemo(() => parsePlan(text, { start: start || today, people }), [text, start, today, people])

  const initiatives = plan.items.filter((i) => i.phase_type !== "milestone").length
  const milestones = plan.items.length - initiatives
  const taskCount = canWriteTasks ? plan.items.reduce((n, i) => n + i.tasks.length, 0) : 0
  // Una iniciativa que ya terminó no puede repartir: sus tareas se crean sin día.
  const ended = (item: PlanItem) => item.due_date < today

  const create = useMutation({
    mutationFn: () => projectsApi.createPlan(projectId, plan.items.map((item): PhaseCreateInput => ({
      name: item.name,
      phase_type: item.phase_type,
      start_date: item.start_date,
      due_date: item.due_date,
      color: item.color,
      owner_id: item.owner_id,
      tasks: canWriteTasks ? item.tasks.map(taskSeed) : [],
      distribute_tasks: distribute && !ended(item),
    }))),
    onSuccess: async (result) => {
      await invalidateProjectChange(queryClient, { clientId: clientId ?? undefined })
      const parts = [
        initiatives && plural(initiatives, "iniciativa", "iniciativas"),
        milestones && plural(milestones, "hito", "hitos"),
        result.tasks_created && plural(result.tasks_created, "tarea", "tareas"),
      ].filter(Boolean)
      toast.success(`Plan creado: ${parts.join(", ")}${result.tasks_scheduled ? ` · ${result.tasks_scheduled} planificadas en la Semana` : ""}`)
      onOpenChange(false)
    },
    onError: (error) => toast.error(getErrorMessage(error, "No se pudo crear el plan; no se ha creado nada")),
  })

  const summary = [
    initiatives && plural(initiatives, "iniciativa", "iniciativas"),
    milestones && plural(milestones, "hito", "hitos"),
    taskCount && plural(taskCount, "tarea", "tareas"),
  ].filter(Boolean).join(", ")

  return (
    <Dialog open={open} onOpenChange={onOpenChange} variant="side">
      <DialogHeader>
        <DialogTitle>Pegar plan</DialogTitle>
        <p className="text-sm text-muted-foreground">
          Escribe o pega el plan y revisa la vista previa: no se crea nada hasta que lo confirmes.
        </p>
      </DialogHeader>

      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (plan.items.length && !create.isPending) create.mutate() }}>
        <div className="space-y-1.5">
          <Label htmlFor="plan-text">Plan</Label>
          <Textarea
            id="plan-text"
            autoFocus
            rows={9}
            className="mono text-xs"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={EXAMPLE}
          />
          <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
            <li>Cada línea es una <strong>iniciativa</strong>; las que empiezan por <span className="mono">-</span> o con sangría son sus <strong>tareas</strong>.</li>
            <li><span className="mono">◆</span> o <span className="mono">Hito:</span> delante = <strong>hito</strong> (un día).</li>
            <li>Fechas (<span className="mono">15 ene – 15 feb</span>, <span className="mono">hasta 30/01</span>) o duración (<span className="mono">(2 semanas)</span>, <span className="mono">3 días</span>, <span className="mono">1 mes</span>). Sin nada: 2 semanas, una detrás de otra.</li>
            <li><span className="mono">@persona</span> asigna y <span className="mono">(2h)</span> estima.</li>
          </ul>
          {!text && (
            <Button type="button" size="sm" variant="ghost" className="px-0 text-xs" onClick={() => setText(EXAMPLE)}>
              Probar con el ejemplo
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="plan-start">Lo que no lleva fecha empieza el</Label>
            <Input id="plan-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </div>
          {canWriteTasks && (
            <label className="flex items-start gap-2 self-end pb-1.5 text-sm">
              <input type="checkbox" className="mt-0.5" checked={distribute} onChange={(e) => setDistribute(e.target.checked)} />
              <span>Repartir las tareas por los días de su iniciativa</span>
            </label>
          )}
        </div>

        {(plan.items.length > 0 || plan.warnings.length > 0) && (
          <section aria-label="Vista previa" className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3">
            <h3 className="text-sm font-medium">Vista previa{summary ? ` · ${summary}` : ""}</h3>
            {plan.warnings.length > 0 && (
              <ul role="status" className="space-y-0.5 text-xs text-amber-600 dark:text-amber-400">
                {plan.warnings.map((w) => <li key={w}>{w}</li>)}
              </ul>
            )}
            {!canWriteTasks && plan.items.some((i) => i.tasks.length) && (
              <p className="text-xs text-amber-600 dark:text-amber-400">No puedes crear tareas: se crearán sólo las iniciativas y los hitos.</p>
            )}
            <ol className="space-y-1.5">
              {plan.items.map((item) => (
                <PreviewRow key={item.line} item={item} showTasks={canWriteTasks} distribute={distribute} ended={ended(item)} />
              ))}
            </ol>
          </section>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="submit" disabled={!plan.items.length} isLoading={create.isPending}>
            <ClipboardPaste className="mr-1.5 h-3.5 w-3.5" />
            {plan.items.length ? `Crear ${summary}` : "Crear"}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function PreviewRow({ item, showTasks, distribute, ended }: { item: PlanItem; showTasks: boolean; distribute: boolean; ended: boolean }) {
  const milestone = item.phase_type === "milestone"
  const dates = milestone ? shortDay(item.due_date) : `${shortDay(item.start_date)} → ${shortDay(item.due_date)}`
  const tasks = showTasks ? item.tasks : []
  return (
    <li className="rounded-md border border-border/60 bg-card px-2.5 py-1.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        {milestone
          ? <Diamond aria-label="Hito" className="h-3.5 w-3.5 shrink-0" style={{ color: phaseHex(item.color), fill: phaseHex(item.color) }} />
          : <span aria-hidden className="h-2.5 w-4 shrink-0 rounded-sm" style={{ backgroundColor: phaseHex(item.color) }} />}
        <span className="font-medium">{item.name}</span>
        <span className="mono text-xs text-muted-foreground">{dates}</span>
        {item.owner_name && <span className="text-xs text-muted-foreground">· {item.owner_name}</span>}
      </div>
      {item.dates_note && <p className="text-[11px] text-muted-foreground">{item.dates_note}</p>}
      {tasks.length > 0 && (
        <details className="mt-1 text-xs">
          <summary className="cursor-pointer select-none text-muted-foreground">
            {plural(tasks.length, "tarea", "tareas")}
            {milestone || !distribute ? " · sin día" : ended ? " · sin día (ya terminó)" : ` · repartida${tasks.length === 1 ? "" : "s"} por sus días`}
          </summary>
          <ul className="mt-1 space-y-0.5 pl-4">
            {tasks.map((task, i) => (
              <li key={i} className="list-disc">
                {task.title}
                {task.who && <span className="text-muted-foreground"> · {task.who}</span>}
                {task.estimated_minutes && <span className="mono text-muted-foreground"> · {formatMinutes(task.estimated_minutes)}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}

function formatMinutes(minutes: number) {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`
}
