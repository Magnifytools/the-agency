import { CalendarDays, CheckSquare, Users, ClipboardList, FileText, Settings, type LucideIcon } from "lucide-react"
import { isHidden } from "@/lib/hidden-modules"

export type AreaId = "today" | "work" | "clients" | "reports" | "update" | "settings"
export interface AreaLink { to: string; label: string; mobileLabel?: string; module?: string; hidden?: string; admin?: boolean
  /** Cómo se llamaba antes: ⌘K lo sigue encontrando. */
  aliases?: string }
export interface NavigationArea { id: AreaId; label: string; mobileLabel?: string; icon: LucideIcon; links: AreaLink[] }

const areas: NavigationArea[] = [
  { id: "today", label: "Hoy", icon: CalendarDays, links: [
    { to: "/tasks?view=my_day", label: "Mi agenda", module: "tasks" },
    { to: "/incidents", label: "Alertas" },
    { to: "/dashboard", label: "Visión general", module: "dashboard" },
  ] },
  { id: "work", label: "Trabajo", icon: CheckSquare, links: [
    { to: "/tasks?view=tareas", label: "Tareas", module: "tasks" },
    { to: "/projects", label: "Proyectos", module: "projects" },
    { to: "/timesheet", label: "Horas", module: "timesheet" },
    { to: "/inbox", label: "Por aclarar", module: "tasks" },
    { to: "/leads", label: "Pipeline", module: "growth", hidden: "leads" },
    { to: "/growth", label: "Ideas", module: "growth", hidden: "growth" },
    { to: "/proposals", label: "Presupuestos", module: "proposals", hidden: "proposals" },
  ] },
  { id: "clients", label: "Clientes", icon: Users, links: [
    { to: "/clients", label: "Clientes", module: "clients" },
    { to: "/web", label: "Disponibilidad web", mobileLabel: "Webs", module: "web" },
    { to: "/web/cambios", label: "Cambios web", mobileLabel: "Cambios", module: "web" },
  ] },
  // Lo que recibe el cliente (semanal y mensual) y lo que el equipo se cuenta cada
  // noche son cosas distintas: cada una tiene su apartado.
  { id: "reports", label: "Reportes", icon: FileText, links: [
    { to: "/digests", label: "Reportes", module: "digests", aliases: "Resúmenes de clientes, informes" },
  ] },
  { id: "update", label: "Update interno", mobileLabel: "Update", icon: ClipboardList, links: [
    { to: "/dailys", label: "Update interno", aliases: "Cierre del día, resúmenes" },
  ] },
  { id: "settings", label: "Ajustes", icon: Settings, links: [
    { to: "/settings", label: "Preferencias" },
    { to: "/credentials", label: "Accesos", module: "credentials" },
    { to: "/sugerencias", label: "Sugerencias" },
    { to: "/users", label: "Equipo y permisos", admin: true },
    { to: "/capacity", label: "Capacidad", admin: true, hidden: "capacity" },
    { to: "/discord", label: "Integraciones", admin: true, hidden: "discord" },
    { to: "/finance", label: "Finanzas", admin: true, hidden: "finance" },
  ] },
]

export function navigationFor(canRead: (module: string) => boolean, isAdmin: boolean): NavigationArea[] {
  return areas.map((area) => ({ ...area, links: area.links.filter((link) =>
    (!link.hidden || !isHidden(link.hidden)) && (!link.admin || isAdmin) && (!link.module || canRead(link.module)),
  ) })).filter((area) => area.links.length > 0)
}

export function activeArea(pathname: string, search: string): AreaId {
  if (pathname === "/tasks") {
    const params = new URLSearchParams(search)
    return params.has("qaFilter") || (params.has("view") && params.get("view") !== "my_day") ? "work" : "today"
  }
  if (pathname === "/dashboard" || pathname === "/incidents" || pathname.startsWith("/deliveries/")) return "today"
  if (pathname.startsWith("/clients") || pathname === "/web" || pathname.startsWith("/web/")) return "clients"
  if (pathname === "/digests" || pathname.startsWith("/digests/")) return "reports"
  if (pathname === "/dailys" || pathname.startsWith("/dailys/")) return "update"
  if (["/projects", "/timesheet", "/inbox", "/leads", "/growth", "/proposals"].some((path) => pathname === path || pathname.startsWith(path + "/"))) return "work"
  return "settings"
}

export function activeAreaLink(to: string, pathname: string, search: string): boolean {
  const [path, query] = to.split("?")
  if (path === "/tasks") return pathname === path && activeArea(pathname, search) === (query === "view=my_day" ? "today" : "work")
  // "/web" (disponibilidad) no se enciende en "/web/cambios", que tiene su propio enlace.
  if (path === "/web") return pathname === path
  return pathname === path || pathname.startsWith(path + "/")
}
