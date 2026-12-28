import { useState, type FormEvent } from "react"
import { useSearchParams } from "react-router-dom"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { KeyRound, LogOut, Plus } from "lucide-react"
import { authApi } from "@/lib/api"
import { clientPortalApi, type PortalClient, type PortalProject, type PortalStatus, type PortalTask } from "@/lib/client-portal-api"
import { useAuth } from "@/context/auth-context"
import { usePageTitle } from "@/hooks/use-page-title"
import { taskStatusPresentation } from "@/lib/task-status"
import { cn, getErrorMessage } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ErrorBoundary } from "@/components/ui/error-boundary"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { DeliveredReports } from "@/components/clients/delivered-reports"
import { MetricsTab } from "@/components/clients/metrics/metrics-tab"
import { UptimeCard } from "@/components/web/web-tab"
import { WebExpiryCard } from "@/components/web/web-health-card"

const SECTIONS = [
  { key: "metricas", label: "Métricas", module: "clients" },
  { key: "reportes", label: "Reportes", module: "digests" },
  { key: "proyectos", label: "Proyectos", module: "projects" },
  { key: "tareas", label: "Tareas", module: "tasks" },
  { key: "web", label: "Web", module: "web" },
] as const

function formatDay(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" })
}

/**
 * Lo único que ve quien tiene el acceso limitado a unos clientes: sustituye a la app
 * del equipo entera. Cada sección es una función que un admin le ha dado en Equipo; el
 * servidor cierra todo lo demás (backend/services/client_access.py).
 */
export default function ClientPortalPage() {
  const { user, logout, hasPermission } = useAuth()
  const [params, setParams] = useSearchParams()
  const [passwordOpen, setPasswordOpen] = useState(false)
  const clients = useQuery({ queryKey: ["portal", "clients"], queryFn: clientPortalApi.clients })
  const client = clients.data?.find((c) => String(c.id) === params.get("cliente")) ?? clients.data?.[0]
  const sections = SECTIONS.filter((s) => hasPermission(s.module))
  const section = sections.find((s) => s.key === params.get("seccion")) ?? sections[0]
  usePageTitle(client?.name)
  const go = (next: { cliente?: number; seccion?: string }) =>
    setParams({ cliente: String(next.cliente ?? client?.id ?? ""), seccion: next.seccion ?? section?.key ?? "" }, { replace: true })

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card/50">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-4">
            <span className="text-lg font-bold tracking-tight">Magnify<span className="text-brand">.</span></span>
            {(clients.data?.length ?? 0) > 1 && (
              <Select aria-label="Cliente" value={client?.id} onChange={(e) => go({ cliente: Number(e.target.value) })}>
                {clients.data!.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            )}
          </div>
          <div className="flex items-center gap-1">
            <span className="mr-2 hidden text-sm text-muted-foreground sm:inline">{user?.full_name}</span>
            <Button size="icon" variant="ghost" aria-label="Cambiar contraseña" title="Cambiar contraseña" onClick={() => setPasswordOpen(true)}><KeyRound className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" aria-label="Cerrar sesión" title="Cerrar sesión" onClick={() => void logout()}><LogOut className="h-4 w-4" /></Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6">
        {clients.isPending ? <Skeleton className="h-40 w-full" />
          : clients.isError ? <Retry text="No se pudo cargar tu acceso." onRetry={() => void clients.refetch()} />
          : !client || !section ? (
            <Card><CardContent className="py-8 text-center">
              <h1 className="font-semibold">Ahora mismo no tienes nada que ver aquí</h1>
              <p className="mt-1 text-sm text-muted-foreground">Pide a tu contacto en Magnify que revise tu acceso.</p>
            </CardContent></Card>
          ) : (
            <>
              <h1 className="text-2xl font-bold uppercase tracking-wide">{client.name}</h1>
              <nav aria-label="Secciones" className="flex gap-1 overflow-x-auto border-b border-border pb-2">
                {sections.map((s) => (
                  <button key={s.key} type="button" aria-current={s.key === section.key ? "page" : undefined} onClick={() => go({ seccion: s.key })}
                    className={cn("min-h-11 whitespace-nowrap rounded-lg px-3 py-2 text-sm", s.key === section.key ? "bg-muted font-semibold text-foreground" : "text-muted-foreground hover:text-foreground")}>
                    {s.label}
                  </button>
                ))}
              </nav>
              <ErrorBoundary key={`${client.id}-${section.key}`} section={section.label}>
                <Section name={section.key} client={client} canWriteTasks={hasPermission("tasks", true)} />
              </ErrorBoundary>
            </>
          )}
      </main>
      <PasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />
    </div>
  )
}

function Section({ name, client, canWriteTasks }: { name: (typeof SECTIONS)[number]["key"]; client: PortalClient; canWriteTasks: boolean }) {
  switch (name) {
    case "metricas": return <MetricsTab client={client} external />
    case "reportes": return <Reports clientId={client.id} />
    case "proyectos": return <Projects clientId={client.id} />
    case "tareas": return <Tasks clientId={client.id} canWrite={canWriteTasks} />
    case "web": return <div className="space-y-4"><UptimeCard clientId={client.id} website={client.website} /><WebExpiryCard clientId={client.id} /></div>
  }
}

function Retry({ text, onRetry }: { text: string; onRetry: () => void }) {
  return <div role="alert" className="flex items-center justify-between gap-3 text-sm">{text}<Button size="sm" variant="outline" onClick={onRetry}>Reintentar</Button></div>
}

function Reports({ clientId }: { clientId: number }) {
  const query = useQuery({ queryKey: ["portal", clientId, "reports"], queryFn: () => clientPortalApi.reports(clientId) })
  if (query.isPending) return <Skeleton className="h-64 w-full" />
  if (query.isError) return <Retry text="No se pudieron cargar los reportes." onRetry={() => void query.refetch()} />
  return <DeliveredReports title="Reportes" digests={query.data} download={(id) => clientPortalApi.reportPdf(clientId, id)} />
}

const PROJECT_STATUS: Record<PortalProject["status"], string> = {
  planning: "En preparación", active: "En marcha", on_hold: "En pausa", completed: "Terminado", cancelled: "Cancelado",
}
const PHASE_STATUS = { pending: "Pendiente", in_progress: "En curso", completed: "Hecho" } as const

function Projects({ clientId }: { clientId: number }) {
  const query = useQuery({ queryKey: ["portal", clientId, "projects"], queryFn: () => clientPortalApi.projects(clientId) })
  if (query.isPending) return <Skeleton className="h-64 w-full" />
  if (query.isError) return <Retry text="No se pudieron cargar los proyectos." onRetry={() => void query.refetch()} />
  if (query.data.length === 0) return <p className="text-sm text-muted-foreground">Todavía no hay proyectos.</p>
  return (
    <div className="space-y-4">
      {query.data.map((project) => (
        <Card key={project.id}>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
            <CardTitle className="text-base">{project.name}</CardTitle>
            <Badge variant={project.status === "active" ? "success" : "secondary"}>{PROJECT_STATUS[project.status]}</Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            {project.tasks_total > 0 && (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">{project.tasks_done} de {project.tasks_total} tareas hechas</p>
                <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div className="h-full bg-brand" style={{ width: `${Math.round((project.tasks_done / project.tasks_total) * 100)}%` }} />
                </div>
              </div>
            )}
            {project.phases.length === 0 ? <p className="text-sm text-muted-foreground">Sin hoja de ruta todavía.</p> : (
              <ol className="divide-y divide-border">
                {project.phases.map((phase) => (
                  <li key={phase.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className={cn(phase.status === "completed" && "text-muted-foreground")}>{phase.milestone && <span title="Hito" className="mr-1 text-brand">◆</span>}{phase.name}</span>
                    <span className="flex items-center gap-3 text-xs text-muted-foreground">
                      {phase.milestone || !phase.start_date
                        ? phase.due_date && formatDay(phase.due_date)
                        : `${formatDay(phase.start_date)}${phase.due_date ? ` – ${formatDay(phase.due_date)}` : ""}`}
                      <Badge variant={phase.status === "completed" ? "success" : phase.status === "in_progress" ? "warning" : "outline"}>{PHASE_STATUS[phase.status]}</Badge>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

const EDITABLE: { value: PortalStatus; label: string }[] = [
  { value: "pending", label: "Pendiente" }, { value: "in_progress", label: "En curso" },
  { value: "in_review", label: "En revisión" }, { value: "completed", label: "Hecho" },
]

function Tasks({ clientId, canWrite }: { clientId: number; canWrite: boolean }) {
  const qc = useQueryClient()
  const queryKey = ["portal", clientId, "tasks"]
  const [creating, setCreating] = useState(false)
  const query = useQuery({ queryKey, queryFn: () => clientPortalApi.tasks(clientId) })
  const status = useMutation({
    mutationFn: ({ id, value }: { id: number; value: PortalStatus }) => clientPortalApi.setTaskStatus(clientId, id, value),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["portal", clientId] }),
    onError: (e) => toast.error(getErrorMessage(e, "No se pudo cambiar el estado")),
  })
  if (query.isPending) return <Skeleton className="h-64 w-full" />
  if (query.isError) return <Retry text="No se pudieron cargar las tareas." onRetry={() => void query.refetch()} />
  const groups = [
    { title: "Abiertas", tasks: query.data.filter((t) => t.status !== "completed") },
    { title: "Hechas en los últimos 30 días", tasks: query.data.filter((t) => t.status === "completed") },
  ]
  return (
    <div className="space-y-4">
      {canWrite && <div className="flex justify-end"><Button size="sm" onClick={() => setCreating(true)}><Plus className="mr-1 h-4 w-4" /> Nueva tarea</Button></div>}
      {groups.map(({ title, tasks }) => (
        <Card key={title}>
          <CardHeader><CardTitle className="text-base">{title} <span className="mono text-xs text-muted-foreground">{tasks.length}</span></CardTitle></CardHeader>
          <CardContent>
            {tasks.length === 0 ? <p className="text-sm text-muted-foreground">Ninguna.</p> : (
              <ul className="divide-y divide-border">
                {tasks.map((task) => (
                  <TaskRow key={task.id} task={task} canWrite={canWrite} saving={status.isPending} onStatus={(value) => status.mutate({ id: task.id, value })} />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ))}
      <NewTaskDialog clientId={clientId} open={creating} onOpenChange={setCreating} onCreated={() => void qc.invalidateQueries({ queryKey: ["portal", clientId] })} />
    </div>
  )
}

function TaskRow({ task, canWrite, saving, onStatus }: { task: PortalTask; canWrite: boolean; saving: boolean; onStatus: (value: PortalStatus) => void }) {
  const { group, label } = taskStatusPresentation(task.status, task.scheduled_date)
  const meta = [task.project, task.assignee && `Lo lleva ${task.assignee}`,
    task.status === "completed" ? task.completed_at && `Hecha el ${formatDay(task.completed_at)}` : task.due_date && `Para el ${formatDay(task.due_date)}`].filter(Boolean)
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 py-3">
      <div className="min-w-0 flex-1 basis-64">
        {task.description ? (
          <details>
            <summary className="cursor-pointer text-sm font-medium">{task.title}</summary>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">{task.description}</p>
          </details>
        ) : <p className="text-sm font-medium">{task.title}</p>}
        {meta.length > 0 && <p className="mt-0.5 text-xs text-muted-foreground">{meta.join(" · ")}</p>}
      </div>
      {canWrite ? (
        <Select aria-label={`Estado de ${task.title}`} className="h-9 w-36 text-xs" disabled={saving} value={group} onChange={(e) => onStatus(e.target.value as PortalStatus)}>
          {/* «En espera» lo pone el equipo (pide a quién se espera): se ve, pero no se elige. */}
          {group === "waiting" && <option value="waiting" disabled>En espera</option>}
          {EDITABLE.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </Select>
      ) : <Badge variant={group === "completed" ? "success" : group === "pending" ? "secondary" : "warning"}>{label}</Badge>}
    </li>
  )
}

function NewTaskDialog({ clientId, open, onOpenChange, onCreated }: { clientId: number; open: boolean; onOpenChange: (open: boolean) => void; onCreated: () => void }) {
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [due, setDue] = useState("")
  const create = useMutation({
    mutationFn: () => clientPortalApi.createTask(clientId, { title: title.trim(), ...(description.trim() && { description: description.trim() }), ...(due && { due_date: due }) }),
    onSuccess: () => {
      toast.success("Tarea creada. El equipo ya la ve.")
      setTitle(""); setDescription(""); setDue("")
      onOpenChange(false)
      onCreated()
    },
    onError: (e) => toast.error(getErrorMessage(e, "No se pudo crear la tarea")),
  })
  const submit = (e: FormEvent) => { e.preventDefault(); create.mutate() }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader><DialogTitle>Nueva tarea</DialogTitle></DialogHeader>
      <form onSubmit={submit} className="space-y-4 pt-2">
        <div className="space-y-2"><Label htmlFor="portal-title">Qué hay que hacer</Label><Input id="portal-title" value={title} maxLength={255} onChange={(e) => setTitle(e.target.value)} required /></div>
        <div className="space-y-2"><Label htmlFor="portal-description">Detalle (opcional)</Label><Textarea id="portal-description" rows={5} value={description} onChange={(e) => setDescription(e.target.value)} /></div>
        <div className="space-y-2"><Label htmlFor="portal-due">Para cuándo (opcional)</Label><Input id="portal-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="submit" disabled={!title.trim() || create.isPending}>{create.isPending ? "Creando…" : "Crear tarea"}</Button>
        </div>
      </form>
    </Dialog>
  )
}

function PasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const change = useMutation({
    mutationFn: () => authApi.changePassword(current, next),
    onSuccess: () => { toast.success("Contraseña cambiada"); setCurrent(""); setNext(""); onOpenChange(false) },
    onError: (e) => toast.error((e as { response?: { status?: number } }).response?.status === 400 ? "La contraseña actual no es correcta" : getErrorMessage(e, "No se pudo cambiar")),
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader><DialogTitle>Cambiar contraseña</DialogTitle></DialogHeader>
      <form onSubmit={(e) => { e.preventDefault(); change.mutate() }} className="space-y-4 pt-2">
        <div className="space-y-2"><Label htmlFor="portal-current">Contraseña actual</Label><Input id="portal-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required /></div>
        <div className="space-y-2"><Label htmlFor="portal-new">Contraseña nueva (mínimo 8 caracteres)</Label><Input id="portal-new" type="password" autoComplete="new-password" minLength={8} value={next} onChange={(e) => setNext(e.target.value)} required /></div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="submit" disabled={change.isPending || current.length < 8 || next.length < 8}>Cambiar</Button>
        </div>
      </form>
    </Dialog>
  )
}
