import { useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { usersApi } from "@/lib/api"
import type { User } from "@/lib/types"
import { useAuth } from "@/context/auth-context"
import { usePagination } from "@/hooks/use-pagination"
import { Pagination } from "@/components/ui/pagination"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table"
import { Pencil, Plus, Shield } from "lucide-react"
import { toast } from "sonner"
import type { UserCreate, UserRole } from "@/lib/types"

const REGIONES = [
  "MAD", "CAT", "AND", "VAL", "GAL", "PV", "CYL", "CLM",
  "ARA", "EXT", "MUR", "NAV", "AST", "CAN", "BAL", "RIO", "CANT", "CEU", "MEL",
] as const
import { getErrorMessage } from "@/lib/utils"
import { formatCurrency } from "@/lib/format"
import { generatePassword } from "@/lib/password-generator"
import { EMPTY_ACCESS, accessPayload, accessState, limitedAccessProblem, type AccessModule, type AccessState } from "@/lib/user-access"
import { AccessEditor } from "@/components/users/access-editor"
import { SkeletonTableRow } from "@/components/ui/skeleton"

const ALL_MODULES: AccessModule[] = [
  { key: "dashboard", label: "Dashboard", group: "General", hint: "KPIs, alertas y resumen ejecutivo" },
  { key: "clients", label: "Clientes", group: "General", hint: "Gestión de clientes y contactos" },
  { key: "projects", label: "Proyectos", group: "General", hint: "Proyectos, fases, Gantt y detalle" },
  { key: "tasks", label: "Tareas", group: "General", hint: "Crear, editar y gestionar tareas" },
  { key: "timesheet", label: "Timesheet", group: "General", hint: "Timer, time entries y registro de horas" },
  { key: "pm", label: "PM", group: "General", hint: "Vista de project manager y asignaciones" },
  { key: "digests", label: "Reportes", group: "General", hint: "Reporte semanal y mensual de cada cliente" },
  { key: "communications", label: "Comunicaciones", group: "General", hint: "Seguimiento de emails y contactos" },
  { key: "credentials", label: "Accesos", group: "General", hint: "Contraseñas compartidas: sólo ve las que le compartan" },
  { key: "web", label: "Webs", group: "General", hint: "Disponibilidad de las webs: ver (lectura) y gestionar URLs (escritura). Slack, sólo admin" },
  { key: "growth", label: "Pipeline + Buffer", group: "Crecimiento", hint: "CRM de leads y buffer de ideas ICE" },
  { key: "proposals", label: "Presupuestos", group: "Crecimiento", hint: "Creación y envío de propuestas" },
  { key: "finance_dashboard", label: "Dashboard Financiero", group: "Finanzas", hint: "Resumen financiero global" },
  { key: "finance_income", label: "Ingresos", group: "Finanzas", hint: "Registro y gestión de ingresos" },
  { key: "finance_expenses", label: "Gastos", group: "Finanzas", hint: "Registro y categorización de gastos" },
  { key: "finance_taxes", label: "Impuestos", group: "Finanzas", hint: "IVA, IRPF y obligaciones fiscales" },
  { key: "finance_forecasts", label: "Previsiones", group: "Finanzas", hint: "Proyecciones y flujo de caja" },
  { key: "finance_advisor", label: "Advisor", group: "Finanzas", hint: "Recomendaciones financieras con IA" },
  { key: "finance_import", label: "Importar", group: "Finanzas", hint: "Importar datos desde CSV/Holded" },
]

// Un usuario puede conservar filas de módulos ya eliminados (p. ej. "billing").
// No se reenvían al guardar: el backend rechaza módulos que no reconoce.
const KNOWN_MODULES = new Set(ALL_MODULES.map((m) => m.key))

const limitedLabel = (u: User) => {
  const n = u.limited_client_ids?.length ?? 0
  return n === 1 ? "Sólo 1 cliente" : `Sólo ${n} clientes`
}

export default function UsersPage() {
  const queryClient = useQueryClient()
  const { page, pageSize, setPage } = usePagination(25)
  const { user: currentUser } = useAuth()
  const [editing, setEditing] = useState<User | null>(null)
  const [deactivationUser, setDeactivationUser] = useState<User | null>(null)
  const [permissionsUser, setPermissionsUser] = useState<User | null>(null)
  const [accessDraft, setAccessDraft] = useState<AccessState | null>(null)

  const [isInviteOpen, setIsInviteOpen] = useState(false)
  const [inviteData, setInviteData] = useState<UserCreate>({
    email: "",
    password: "",
    full_name: "",
    role: "member",
    hourly_rate: null,
  })
  const [passwordShown, setPasswordShown] = useState(false)
  const [inviteAccess, setInviteAccess] = useState<AccessState>(EMPTY_ACCESS)

  const usersQuery = useQuery({
    queryKey: ["users", page, pageSize],
    queryFn: () => usersApi.list({ page, page_size: pageSize }),
  })
  const data = usersQuery.isError ? undefined : usersQuery.data
  const users = data?.items ?? []

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<User> }) =>
      usersApi.update(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] })
      setEditing(null)
      toast.success("Usuario actualizado")
    },
    onError: (err) => toast.error(getErrorMessage(err, "Error al actualizar")),
  })

  const impactQuery = useQuery({
    queryKey: ["user-deactivation-impact", deactivationUser?.id],
    queryFn: () => usersApi.deactivationImpact(deactivationUser!.id),
    enabled: !!deactivationUser?.is_active,
  })

  const activeMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: number; isActive: boolean }) =>
      usersApi.update(id, { is_active: isActive }),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ["users"] })
      queryClient.invalidateQueries({ queryKey: ["users-all"] })
      queryClient.invalidateQueries({ queryKey: ["tasks"] })
      queryClient.invalidateQueries({ queryKey: ["projects"] })
      setDeactivationUser(null)
      toast.success(updated.is_active ? "Miembro reactivado" : "Miembro desactivado")
    },
    onError: (err) => toast.error(getErrorMessage(err, "No se pudo cambiar el acceso")),
  })

  const createMutation = useMutation({
    mutationFn: (data: UserCreate) => usersApi.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] })
      toast.success("Miembro invitado correctamente")
      setIsInviteOpen(false)
      setInviteData({ email: "", password: "", full_name: "", role: "member", hourly_rate: null })
      setInviteAccess(EMPTY_ACCESS)
    },
    onError: (err) => toast.error(getErrorMessage(err, "Error al invitar")),
  })

  // Acceso: clientes y funciones
  const permissionsQuery = useQuery({
    queryKey: ["user-access", permissionsUser?.id],
    queryFn: () => usersApi.getAccess(permissionsUser!.id),
    enabled: !!permissionsUser,
  })

  // Lo guardado, hasta que se toca algo.
  const access = accessDraft ?? (permissionsQuery.data ? accessState(permissionsQuery.data) : EMPTY_ACCESS)

  const permissionsMutation = useMutation({
    mutationFn: () => usersApi.updateAccess(permissionsUser!.id, accessPayload(access, KNOWN_MODULES)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["user-access", permissionsUser?.id] })
      queryClient.invalidateQueries({ queryKey: ["users"] })
      toast.success("Permisos actualizados")
      setPermissionsUser(null)
    },
    onError: (err) => toast.error(getErrorMessage(err, "Error al actualizar permisos")),
  })
  const accessProblem = limitedAccessProblem(access)
  const inviteProblem = limitedAccessProblem(inviteAccess)

  const handleSubmitEdit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!editing) return
    const fd = new FormData(e.currentTarget)
    const data: Partial<User> = {
      full_name: fd.get("full_name") as string,
      short_name: (fd.get("short_name") as string) || null,
      job_title: (fd.get("job_title") as string) || null,
      birthday: (fd.get("birthday") as string) || null,
      locality: (fd.get("locality") as string) || null,
      region: (fd.get("region") as string) || null,
      morning_reminder_time: (fd.get("morning_reminder_time") as string) || null,
      evening_reminder_time: (fd.get("evening_reminder_time") as string) || null,
    }
    if (currentUser?.role === "admin") {
      data.hourly_rate = fd.get("hourly_rate") ? Number(fd.get("hourly_rate")) : null
      data.cost_per_hour = fd.get("cost_per_hour") ? Number(fd.get("cost_per_hour")) : 0
      data.available_hours_month = fd.get("available_hours_month") ? Number(fd.get("available_hours_month")) : 147
      data.role = fd.get("role") as UserRole
    }
    updateMutation.mutate({ id: editing.id, data })
  }

  const handleSubmitInvite = (e: React.FormEvent) => {
    e.preventDefault()
    if (inviteProblem) return
    if (!inviteAccess.limited) return createMutation.mutate(inviteData)
    const { client_ids, permissions } = accessPayload(inviteAccess, KNOWN_MODULES)
    createMutation.mutate({ ...inviteData, role: "member", hourly_rate: null, client_ids: client_ids ?? [], permissions })
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-center">
        <h1 className="text-2xl font-bold uppercase tracking-wide">Equipo</h1>
        {currentUser?.role === "admin" && (
          <Button onClick={() => setIsInviteOpen(true)} className="w-full sm:w-auto">
            <Plus className="h-4 w-4 mr-2" /> Invitar Miembro
          </Button>
        )}
      </div>

      {usersQuery.isPending ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nombre</TableHead>
              <TableHead>Nombre corto</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Puesto</TableHead>
              <TableHead>Ciudad</TableHead>
              <TableHead>Rol</TableHead>
              <TableHead>Tarifa/h</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead>Acciones</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {Array.from({ length: 3 }).map((_, i) => <SkeletonTableRow key={i} cols={9} />)}
          </TableBody>
        </Table>
      ) : usersQuery.isError ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border p-4"><p className="text-sm">No se pudo cargar el equipo.</p><Button variant="outline" size="sm" onClick={() => void usersQuery.refetch()}>Reintentar</Button></div>
      ) : (
        <>
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nombre</TableHead>
                  <TableHead>Nombre corto</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Puesto</TableHead>
                  <TableHead>Ciudad</TableHead>
                  <TableHead>Rol</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Tarifa/h</TableHead>
                  <TableHead>Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((u) => (
                  <TableRow key={u.id}>
                    <TableCell className="font-medium">{u.full_name}</TableCell>
                    <TableCell>{u.short_name ?? "-"}</TableCell>
                    <TableCell>{u.email}</TableCell>
                    <TableCell>{u.job_title ?? "-"}</TableCell>
                    <TableCell>{u.locality ?? "-"}</TableCell>
                    <TableCell>
                      <Badge variant={u.role === "admin" ? "default" : "secondary"}>
                        {u.role === "admin" ? "Admin" : u.client_limited ? limitedLabel(u) : "Miembro"}
                      </Badge>
                    </TableCell>
                    <TableCell><Badge variant={u.is_active ? "secondary" : "outline"}>{u.is_active ? "Activo" : "Inactivo"}</Badge></TableCell>
                    <TableCell className="mono">{u.hourly_rate != null ? `${formatCurrency(u.hourly_rate)}/h` : "-"}</TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        <Button variant="ghost" size="icon" aria-label="Editar usuario" onClick={() => setEditing(u)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        {currentUser?.role === "admin" && u.role !== "admin" && (
                          <Button variant="ghost" size="icon" aria-label="Permisos" onClick={() => { setAccessDraft(null); setPermissionsUser(u) }}>
                            <Shield className="h-4 w-4" />
                          </Button>
                        )}
                        {currentUser?.role === "admin" && u.id !== currentUser.id && (
                          <Button variant="ghost" size="sm" onClick={() => setDeactivationUser(u)}>
                            {u.is_active ? "Desactivar" : "Reactivar"}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="md:hidden space-y-3">
            {users.map((u) => (
              <div key={u.id} className="rounded-lg border border-border p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">{u.full_name}</p>
                    {u.job_title && <p className="text-xs text-muted-foreground">{u.job_title}</p>}
                  </div>
                  <Badge variant={u.role === "admin" ? "default" : "secondary"}>
                    {u.role === "admin" ? "Admin" : u.client_limited ? limitedLabel(u) : "Miembro"}
                  </Badge>
                </div>
                <Badge variant={u.is_active ? "secondary" : "outline"}>{u.is_active ? "Activo" : "Inactivo"}</Badge>
                <p className="text-sm text-muted-foreground break-all">{u.email}</p>
                {u.locality && <p className="text-xs text-muted-foreground">{u.locality}</p>}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm mono">{u.hourly_rate != null ? `${formatCurrency(u.hourly_rate)}/h` : "-"}</p>
                  <div className="flex flex-wrap justify-end gap-2">
                    {currentUser?.role === "admin" && u.role !== "admin" && (
                      <Button variant="outline" size="sm" onClick={() => { setAccessDraft(null); setPermissionsUser(u) }}>
                        <Shield className="h-4 w-4 mr-2" />
                        Permisos
                      </Button>
                    )}
                    <Button variant="outline" size="sm" onClick={() => setEditing(u)}>
                      <Pencil className="h-4 w-4 mr-2" />
                      Editar
                    </Button>
                    {currentUser?.role === "admin" && u.id !== currentUser.id && (
                      <Button variant="outline" size="sm" onClick={() => setDeactivationUser(u)}>
                        {u.is_active ? "Desactivar" : "Reactivar"}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <Pagination page={page} pageSize={pageSize} total={data?.total ?? 0} onPageChange={setPage} />

      <Dialog open={!!deactivationUser} onOpenChange={(open) => !open && setDeactivationUser(null)}>
        <DialogHeader>
          <DialogTitle>{deactivationUser?.is_active ? "Desactivar acceso" : "Reactivar acceso"} — {deactivationUser?.full_name}</DialogTitle>
        </DialogHeader>
        {deactivationUser?.is_active ? (
          <div className="space-y-4 text-sm">
            <p>Perderá el acceso a la aplicación. Sus tareas y proyectos conservarán el responsable actual hasta que lo cambiéis.</p>
            {impactQuery.isPending || impactQuery.isFetching ? <p>Calculando trabajo asignado…</p> : impactQuery.isError ? (
              <div role="alert" className="space-y-2">
                <p>No se pudo calcular el trabajo asignado. Reintenta antes de desactivar.</p>
                <Button variant="outline" size="sm" onClick={() => void impactQuery.refetch()}>Reintentar</Button>
              </div>
            ) : (
              <div className="rounded-lg border border-border p-3 space-y-2">
                <p><strong>{impactQuery.data.open_tasks}</strong> tareas abiertas y <strong>{impactQuery.data.portfolio_projects}</strong> proyectos en cartera seguirán a su nombre.</p>
                <p className="text-muted-foreground">Después podrás revisar y reasignar ese trabajo en <a className="underline" href={`/tasks?view=all&assigned=${deactivationUser.id}`}>Tareas</a> y <a className="underline" href={`/projects?owner=${deactivationUser.id}`}>Proyectos</a>.</p>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDeactivationUser(null)}>Cancelar</Button>
              <Button disabled={!impactQuery.isSuccess || impactQuery.isFetching || activeMutation.isPending} onClick={() => activeMutation.mutate({ id: deactivationUser.id, isActive: false })}>Confirmar desactivación</Button>
            </div>
          </div>
        ) : deactivationUser ? (
          <div className="space-y-4 text-sm">
            <p>Recuperará el acceso según sus permisos actuales. Las asignaciones conservadas no cambian.</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDeactivationUser(null)}>Cancelar</Button>
              <Button disabled={activeMutation.isPending} onClick={() => activeMutation.mutate({ id: deactivationUser.id, isActive: true })}>Confirmar reactivación</Button>
            </div>
          </div>
        ) : null}
      </Dialog>

      {/* Edit Dialog */}
      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogHeader>
          <DialogTitle>Editar usuario</DialogTitle>
        </DialogHeader>
        {editing && (
          <form onSubmit={handleSubmitEdit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="short_name">Nombre corto</Label>
                <Input id="short_name" name="short_name" defaultValue={editing?.short_name ?? ""} placeholder="David" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="full_name">Nombre completo</Label>
                <Input id="full_name" name="full_name" defaultValue={editing?.full_name} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="job_title">Puesto</Label>
                <Input id="job_title" name="job_title" defaultValue={editing?.job_title ?? ""} placeholder="SEO Strategist" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="birthday">Cumpleanos</Label>
                <Input id="birthday" name="birthday" type="date" defaultValue={editing?.birthday ?? ""} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="locality">Ciudad</Label>
                <Input id="locality" name="locality" defaultValue={editing?.locality ?? ""} placeholder="Madrid" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="region">Comunidad Autonoma</Label>
                <Select id="region" name="region" defaultValue={editing?.region ?? ""}>
                  <option value="">Seleccionar...</option>
                  {REGIONES.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="morning_reminder_time">Hora sugerida de mañana (no activa avisos)</Label>
                <Input id="morning_reminder_time" name="morning_reminder_time" type="time" defaultValue={editing?.morning_reminder_time ?? "09:00"} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="evening_reminder_time">Hora sugerida de recap (no activa avisos)</Label>
                <Input id="evening_reminder_time" name="evening_reminder_time" type="time" defaultValue={editing?.evening_reminder_time ?? "18:00"} />
              </div>
            </div>
            {currentUser?.role === "admin" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-border">
                <div className="space-y-2">
                  <Label htmlFor="hourly_rate">Tarifa por hora (€)</Label>
                  <Input
                    id="hourly_rate"
                    name="hourly_rate"
                    type="number"
                    step="0.01"
                    defaultValue={editing?.hourly_rate ?? ""}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="cost_per_hour">Coste real por hora (€)</Label>
                  <Input
                    id="cost_per_hour"
                    name="cost_per_hour"
                    type="number"
                    step="0.01"
                    defaultValue={editing?.cost_per_hour ?? 0}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="available_hours_month">Horas disponibles/mes</Label>
                  <Input
                    id="available_hours_month"
                    name="available_hours_month"
                    type="number"
                    step="0.5"
                    defaultValue={editing?.available_hours_month ?? 147}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="role">Rol</Label>
                  <Select id="role" name="role" defaultValue={editing?.role}>
                    <option value="admin">Admin</option>
                    <option value="member">Miembro</option>
                  </Select>
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-4">
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                Cancelar
              </Button>
              <Button type="submit">Guardar</Button>
            </div>
          </form>
        )}
      </Dialog>

      {/* Permissions Dialog */}
      <Dialog open={!!permissionsUser} onOpenChange={(open) => !open && setPermissionsUser(null)}>
        <DialogHeader>
          <DialogTitle>Permisos — {permissionsUser?.full_name}</DialogTitle>
        </DialogHeader>
        {permissionsQuery.isPending ? (
          <p className="text-sm text-muted-foreground py-4">Cargando permisos...</p>
        ) : permissionsQuery.isError ? (
          <div role="alert" className="flex items-center justify-between gap-3 py-4"><p className="text-sm">No se pudieron cargar los permisos de este usuario.</p><Button variant="outline" size="sm" onClick={() => void permissionsQuery.refetch()}>Reintentar</Button></div>
        ) : (
          <div className="space-y-5 pt-4">
            <AccessEditor value={access} onChange={setAccessDraft} teamModules={ALL_MODULES} />
            {accessProblem && <p role="status" className="text-sm text-amber-600">{accessProblem}</p>}
            <div className="flex justify-end gap-2 pt-4 border-t border-border">
              <Button variant="outline" onClick={() => setPermissionsUser(null)}>Cancelar</Button>
              <Button onClick={() => permissionsMutation.mutate()} disabled={permissionsMutation.isPending || !permissionsQuery.isSuccess || !!accessProblem}>
                {permissionsMutation.isPending ? "Guardando..." : "Guardar permisos"}
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Invite Dialog */}
      <Dialog open={isInviteOpen} onOpenChange={setIsInviteOpen}>
        <DialogHeader>
          <DialogTitle>Invitar al Equipo</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmitInvite} className="space-y-4 pt-4">
          <div className="space-y-2">
            <Label htmlFor="new_full_name">Nombre completo</Label>
            <Input
              id="new_full_name"
              required
              value={inviteData.full_name}
              onChange={(e) => setInviteData({ ...inviteData, full_name: e.target.value })}
              placeholder="Ej. Juan Pérez"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="new_email">Email</Label>
            <Input
              id="new_email"
              type="email"
              required
              value={inviteData.email}
              onChange={(e) => setInviteData({ ...inviteData, email: e.target.value })}
              placeholder="juan@agencia.com"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="new_password">Contraseña inicial</Label>
            <Input
              id="new_password"
              type={passwordShown ? "text" : "password"}
              autoComplete="new-password"
              required
              value={inviteData.password}
              onChange={(e) => setInviteData({ ...inviteData, password: e.target.value })}
              placeholder="••••••••"
              minLength={8}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => { setInviteData({ ...inviteData, password: generatePassword({ length: 16 }) }); setPasswordShown(true) }}>Generar</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setPasswordShown((shown) => !shown)}>{passwordShown ? "Ocultar" : "Mostrar"}</Button>
              <span className="text-[11px] text-muted-foreground">La app no envía nada: pásasela tú. Luego puede cambiarla.</span>
            </div>
          </div>
          <AccessEditor value={inviteAccess} onChange={setInviteAccess} />
          {!inviteAccess.limited && <>
          <div className="space-y-2">
            <Label htmlFor="new_role">Rol</Label>
            <Select
              id="new_role"
              value={inviteData.role}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setInviteData({ ...inviteData, role: e.target.value as UserRole })}
            >
              <option value="member">Miembro</option>
              <option value="admin">Administrador</option>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="new_hourly">Tarifa por hora (€)</Label>
            <Input
              id="new_hourly"
              type="number"
              step="0.01"
              min="0"
              value={inviteData.hourly_rate || ""}
              onChange={(e) =>
                setInviteData({
                  ...inviteData,
                  hourly_rate: e.target.value ? parseFloat(e.target.value) : null,
                })
              }
            />
          </div>
          </>}
          {inviteProblem && <p role="status" className="text-sm text-amber-600">{inviteProblem}</p>}
          <div className="flex justify-end gap-2 pt-4">
            <Button type="button" variant="outline" onClick={() => setIsInviteOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={createMutation.isPending || !!inviteProblem}>
              Invitar
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  )
}
