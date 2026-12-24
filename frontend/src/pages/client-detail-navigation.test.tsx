import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"

import ClientDetailPage from "./client-detail-page"

const mocks = vi.hoisted(() => ({
  enabled: new Set(["tasks", "timesheet", "digests", "communications"]),
  permissions: new Set(["tasks", "timesheet", "projects", "digests", "communications"]),
  writePermissions: new Set<string>(),
  admin: false,
  summary: vi.fn(),
  projects: vi.fn(),
  time: vi.fn(),
  health: vi.fn(),
}))

vi.mock("@/lib/hidden-modules", () => ({ isEnabled: (module: string) => mocks.enabled.has(module) }))
vi.mock("@/context/auth-context", () => ({
  useAuth: () => ({ isAdmin: mocks.admin, hasPermission: (module: string, write = false) => write ? mocks.writePermissions.has(module) : mocks.permissions.has(module) }),
}))
vi.mock("@/lib/api", () => ({
  clientsApi: { summary: mocks.summary, recentTimeEntries: mocks.time, whatIf: vi.fn() },
  projectsApi: { listAll: mocks.projects },
  holdedApi: { config: vi.fn(), clientInvoices: vi.fn() },
  clientStatusApi: { get: mocks.health },
}))

vi.mock("@/components/clients/docs/client-docs-tab", () => ({ ClientDocsTab: () => <div>ClientDocsTab</div> }))
vi.mock("@/components/clients/ficha-tab", () => ({ FichaTab: () => <div>FichaTab</div> }))
vi.mock("@/components/clients/client-overview", () => ({
  // Pasa lo que la página le entrega: así los tests de caché/permisos siguen viendo el estado.
  ClientOverview: (props: { status?: { reasons: string[] }; statusFailed: boolean; onRetryStatus: () => void }) => (
    <div>
      <div>VistaGeneral</div>
      {props.status?.reasons.map((reason) => <p key={reason}>{reason}</p>)}
      {props.statusFailed && <><p>No se pudo calcular el estado del cliente.</p><button onClick={props.onRetryStatus}>Reintentar</button></>}
    </div>
  ),
}))
vi.mock("@/components/clients/activity-timeline", () => ({ ActivityTimeline: () => <div>ActivityTimeline</div> }))
vi.mock("@/components/clients/client-ai-advisor", () => ({ ClientAiAdvisor: () => <div>ClientAiAdvisor</div> }))
vi.mock("@/components/clients/contact-list", () => ({ ContactList: () => <div>ContactList</div> }))
vi.mock("@/components/clients/client-dashboard-tab", () => ({ ClientDashboardTab: () => <div>Dashboard</div> }))
vi.mock("@/components/clients/client-settings-tab", () => ({ ClientSettingsTab: () => <div>Settings</div> }))
vi.mock("@/components/clients/seo-control/seo-control-tab", () => ({
  SeoControlTab: ({ onOpenSettings }: { onOpenSettings: () => void }) => (
    <div>ControlSeoTab<button onClick={onOpenSettings}>Ir a configuración</button></div>
  ),
}))
vi.mock("@/components/web/web-tab", () => ({ WebTab: () => <div>WebTab</div> }))
// Tiene sus propios tests (engine-seo-card.test.tsx).
vi.mock("@/components/clients/engine-seo-card", () => ({ EngineSeoCard: () => <div>SEO · Engine</div> }))
vi.mock("@/components/communications/communication-list", () => ({ CommunicationList: () => <div>Communications</div> }))
vi.mock("@/components/timer/timer-button", () => ({ TimerButton: () => null }))
vi.mock("@/components/timer/time-log-dialog", () => ({ TimeLogDialog: () => null }))
vi.mock("@/components/tasks/task-panel", () => ({
  TaskPanel: ({ open, taskId }: { open: boolean; taskId: number | null }) => open ? <div role="dialog">Tarea abierta {taskId}</div> : null,
}))

const summary = {
  client: { id: 5, name: "Acme", status: "active" },
  tasks: [], total_tasks: 0, total_tracked_minutes: 0,
  total_estimated_minutes: 0, total_actual_minutes: 0,
}

function show(tab: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/clients/5?tab=${tab}`]}>
        <Routes><Route path="/clients/:id" element={<ClientDetailPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(tree())
  return { ...view, client, refresh: () => view.rerender(tree()) }
}

describe("client detail areas", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.enabled = new Set(["tasks", "timesheet", "digests", "communications"])
    mocks.permissions = new Set(["clients", "tasks", "timesheet", "projects", "digests", "communications"])
    mocks.writePermissions = new Set(["clients", "tasks", "timesheet", "projects", "digests", "communications"])
    mocks.admin = false
    mocks.summary.mockResolvedValue(summary)
    mocks.projects.mockResolvedValue([])
    mocks.time.mockResolvedValue([])
    mocks.health.mockResolvedValue(null)
  })

  it("keeps a legacy activity URL inside the four-area navigation", async () => {
    show("actividad")
    expect(await screen.findByText("ActivityTimeline")).toBeInTheDocument()
    const nav = screen.getByRole("navigation", { name: "Áreas del cliente" })
    expect(nav).toHaveTextContent("Vista general")
    expect(nav).toHaveTextContent("Trabajo")
    expect(nav).toHaveTextContent("Resultados")
    expect(nav).toHaveTextContent("Relación")
    // Ajustes sale de la fila de áreas: se abre con el engranaje de la cabecera.
    expect(nav).not.toHaveTextContent("Ajustes")
    expect(screen.getByRole("button", { name: "Ajustes del cliente" })).toBeInTheDocument()
    expect(screen.getByLabelText("Área del cliente")).toHaveValue("resumen")
  })

  it("labels an internal client in its detail header", async () => {
    mocks.summary.mockResolvedValueOnce({ ...summary, client: { ...summary.client, is_internal: true } })
    show("ficha")
    expect(await screen.findByText("Interno")).toBeInTheDocument()
  })

  it("hides the financial what-if action while finance is disabled", async () => {
    show("ficha")
    await screen.findByText("VistaGeneral")
    expect(screen.queryByRole("button", { name: "¿Y si pierdo este cliente?" })).not.toBeInTheDocument()
  })

  it("offers the financial what-if action when finance is enabled", async () => {
    mocks.admin = true
    mocks.enabled.add("finance")
    show("panel")
    expect(await screen.findByRole("button", { name: "¿Y si pierdo este cliente?" })).toBeInTheDocument()
  })

  it("shows timer time on the Madrid civil day and preserves manual dates", async () => {
    mocks.time.mockResolvedValueOnce([
      { id: 1, date: "2026-09-21T22:30:00", started_at: "2026-09-21T22:30:00Z", minutes: 30, task_title: "Timer", notes: null, user_name: null },
      { id: 2, date: "2026-09-21T00:00:00", started_at: null, minutes: 15, task_title: "Manual", notes: null, user_name: null },
    ])
    show("tiempo")
    expect(await screen.findByText("Timer")).toBeInTheDocument()
    expect(screen.getByText("Manual")).toBeInTheDocument()
    expect(screen.getByText("22/9/2026")).toBeInTheDocument()
    expect(screen.getByText("21/9/2026")).toBeInTheDocument()
  })

  it("falls back safely when a legacy URL points to a hidden module", async () => {
    mocks.enabled.delete("communications")
    show("comunicaciones")
    expect(await screen.findByText("VistaGeneral")).toBeInTheDocument()
    expect(screen.queryByText("Communications")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Área del cliente")).toHaveValue("resumen")
  })

  it("does not expose or query project work without project permission", async () => {
    mocks.permissions.delete("projects")
    show("proyectos")
    expect(await screen.findByText("VistaGeneral")).toBeInTheDocument()
    await waitFor(() => expect(mocks.projects).not.toHaveBeenCalled())
    expect(screen.queryByRole("option", { name: "Proyectos" })).not.toBeInTheDocument()
  })

  it("keeps the client ficha while task and time projections are unavailable", async () => {
    mocks.permissions.delete("tasks")
    mocks.permissions.delete("timesheet")
    mocks.summary.mockResolvedValue({
      ...summary, tasks: null, total_tasks: null,
      total_tracked_minutes: null, total_estimated_minutes: null, total_actual_minutes: null,
    })
    show("tiempo")

    expect(await screen.findByText("VistaGeneral")).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Acme" })).toBeInTheDocument()
    expect(screen.queryByText("Total tareas")).not.toBeInTheDocument()
    expect(screen.queryByText("Tiempo fichado")).not.toBeInTheDocument()
    expect(screen.queryByRole("option", { name: "Tiempo" })).not.toBeInTheDocument()
    expect(mocks.time).not.toHaveBeenCalled()
  })

  it("hides cached task and time details as soon as permissions change", async () => {
    mocks.summary.mockResolvedValue({
      ...summary,
      tasks: [{ id: 8, title: "Trabajo privado", status: "pending" }],
      total_tasks: 1, total_tracked_minutes: 30,
    })
    const view = show("tareas")
    expect(await screen.findByRole("button", { name: "Trabajo privado" })).toBeInTheDocument()

    mocks.permissions.delete("tasks")
    mocks.permissions.delete("timesheet")
    view.refresh()

    expect(screen.getByText("VistaGeneral")).toBeInTheDocument()
    expect(screen.queryByText("Trabajo privado")).not.toBeInTheDocument()
    expect(screen.queryByText("Total tareas")).not.toBeInTheDocument()
    expect(screen.queryByText("Tiempo fichado")).not.toBeInTheDocument()
  })

  it("shows the financial client panel only for an admin while finance is enabled", async () => {
    mocks.admin = true
    mocks.enabled.add("finance")
    const view = show("panel")
    expect(await screen.findByText("Dashboard")).toBeInTheDocument()

    mocks.admin = false
    view.refresh()
    expect(screen.queryByText("Dashboard")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "¿Y si pierdo este cliente?" })).not.toBeInTheDocument()
  })

  it("shows a retry when the client summary fails", async () => {
    mocks.summary.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(summary)
    show("ficha")

    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo cargar la ficha")
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByText("VistaGeneral")).toBeInTheDocument()
    expect(mocks.summary).toHaveBeenCalledTimes(2)
  })

  it("hides cached status after an error until a fresh response succeeds", async () => {
    const status = {
      client_id: 5, client_name: "Acme", status: "watch", reasons: ["Toca enviar el reporte mensual"],
      seo: null, digests: [{ cadence: "monthly", last_sent_period_end: null, expected_period_end: "2026-09-30", state: "due" }], digest: { cadence: "monthly", last_sent_period_end: null, expected_period_end: "2026-09-30", state: "due" },
      tasks: null, month: null,
    }
    mocks.health.mockResolvedValueOnce(status)
    const { client } = show("ficha")
    expect(await screen.findByText("Toca enviar el reporte mensual")).toBeInTheDocument()

    mocks.health.mockRejectedValueOnce({ response: { status: 403 } })
    await act(async () => { await client.invalidateQueries({ queryKey: ["client-status", 5] }) })
    expect(await screen.findByText("No se pudo calcular el estado del cliente.")).toBeInTheDocument()
    expect(screen.queryByText("Toca enviar el reporte mensual")).not.toBeInTheDocument()

    mocks.health.mockResolvedValueOnce(status)
    await userEvent.click(screen.getAllByRole("button", { name: "Reintentar" }).at(-1)!)
    expect(await screen.findByText("Toca enviar el reporte mensual")).toBeInTheDocument()
  })

  it("does not request or render health without current client permission", async () => {
    mocks.permissions.delete("clients")
    mocks.health.mockResolvedValue({ client_id: 5, client_name: "Acme", status: "act", reasons: ["3 tareas vencidas"], seo: null, digests: [], digest: null, tasks: null, month: null })
    show("ficha")

    expect(screen.getByRole("alert")).toHaveTextContent("No tienes acceso a este cliente.")
    expect(mocks.summary).not.toHaveBeenCalled()
    expect(mocks.health).not.toHaveBeenCalled()
    expect(screen.queryByText("Actuar")).not.toBeInTheDocument()
  })

  it("removes cached client details immediately when client read access is revoked", async () => {
    const view = show("ficha")
    expect(await screen.findByText("VistaGeneral")).toBeInTheDocument()
    mocks.permissions.delete("clients")
    view.refresh()

    expect(screen.getByRole("alert")).toHaveTextContent("No tienes acceso a este cliente.")
    expect(screen.queryByText("VistaGeneral")).not.toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "Acme" })).not.toBeInTheDocument()
    expect(mocks.summary).toHaveBeenCalledTimes(1)
  })

  it("removes cached task signals after task access is revoked", async () => {
    const full = {
      client_id: 5, client_name: "Acme", status: "act", reasons: ["3 tareas vencidas"],
      seo: null, digests: [], digest: null, tasks: { overdue: 3, waiting: 0, followups_late: 0 }, month: null,
    }
    const redacted = { ...full, status: "no_data", reasons: [], tasks: null }
    mocks.health.mockResolvedValueOnce(full).mockResolvedValueOnce(redacted)
    const view = show("ficha")
    expect(await screen.findAllByText("3 tareas vencidas")).not.toHaveLength(0)

    mocks.permissions.delete("tasks")
    view.refresh()
    expect(screen.queryByText("3 tareas vencidas")).not.toBeInTheDocument()
    await waitFor(() => expect(mocks.health).toHaveBeenCalledTimes(2))
  })

  it("keeps summaries useful when optional output modules are hidden", async () => {
    mocks.enabled = new Set(["digests"])
    show("resumenes")

    const link = await screen.findByRole("link", { name: "Abrir reportes de Acme" })
    expect(link).toHaveAttribute("href", "/digests?client_id=5")
    expect(screen.getByLabelText("Área del cliente")).toHaveValue("outputs")
  })

  it("falls back without a link when a saved summaries URL targets a hidden module", async () => {
    mocks.enabled.delete("digests")
    show("resumenes")

    expect(await screen.findByText("VistaGeneral")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /Abrir reportes/ })).not.toBeInTheDocument()
    expect(screen.queryByRole("option", { name: "Reportes" })).not.toBeInTheDocument()
    expect(screen.getByLabelText("Área del cliente")).toHaveValue("resumen")
  })
  it("shows task rows without depending on inactive project or time queries", async () => {
    mocks.summary.mockResolvedValue({ ...summary, tasks: [{ id: 8, title: "Trabajo visible", status: "pending" }] })
    show("tareas")
    expect(await screen.findByRole("button", { name: "Trabajo visible" })).toBeInTheDocument()
    expect(mocks.projects).not.toHaveBeenCalled()
    expect(mocks.time).not.toHaveBeenCalled()
    expect(screen.queryByText("Total tareas")).not.toBeInTheDocument()
  })

  it("puts active work first and keeps the complete history keyboard-accessible", async () => {
    mocks.summary.mockResolvedValue({
      ...summary,
      tasks: [
        { id: 57, title: "Terminada antigua", status: "completed", estimated_minutes: 30, actual_minutes: 40 },
        { id: 12, title: "Esperando material", status: "waiting", estimated_minutes: 15, actual_minutes: 5 },
        { id: 31, title: "Terminada reciente", status: "completed", estimated_minutes: null, actual_minutes: null },
        { id: 8, title: "Trabajo activo", status: "in_progress", estimated_minutes: 60, actual_minutes: 20 },
      ],
    })
    show("tareas")

    expect(await screen.findByRole("table", { name: "Trabajo activo" })).toHaveTextContent("Esperando material")
    expect(screen.getByRole("table", { name: "Trabajo activo" })).toHaveTextContent("Trabajo activo")
    expect(screen.getByRole("button", { name: "Terminada antigua", hidden: true })).not.toBeVisible()

    const completedToggle = screen.getByText("Completadas (2)")
    completedToggle.focus()
    await userEvent.keyboard("{Enter}")

    const history = screen.getByRole("table", { name: "Tareas completadas" })
    expect(history).toHaveTextContent("Terminada antigua")
    expect(history).toHaveTextContent("30m")
    expect(history).toHaveTextContent("40m")
    await userEvent.click(screen.getByRole("button", { name: "Terminada antigua" }))
    expect(screen.getByRole("dialog")).toHaveTextContent("Tarea abierta 57")
  })

  it("loads and retries projects independently from the inactive time query", async () => {
    mocks.projects.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([
      { id: 3, name: "Proyecto visible", status: "active", task_count: 1, completed_task_count: 0, progress_percent: 0 },
    ])
    show("proyectos")
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudieron cargar los proyectos")
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByRole("link", { name: "Proyecto visible" })).toHaveAttribute("href", "/projects/3")
    expect(mocks.time).not.toHaveBeenCalled()
  })

  it("shows time failure instead of a false empty history and retries", async () => {
    mocks.time.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([
      { id: 4, date: "2026-09-17T00:00:00", started_at: null, minutes: 45, task_title: "Tiempo visible", notes: "manual" },
    ])
    show("tiempo")
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo cargar el tiempo")
    expect(screen.queryByText("No hay entradas de tiempo")).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByText("Tiempo visible")).toBeInTheDocument()
    expect(mocks.projects).not.toHaveBeenCalled()
  })

  it("keeps the old ficha (context and contact) one tab away, in Relación", async () => {
    show("contexto")
    expect(await screen.findByText("FichaTab")).toBeInTheDocument()
    expect(screen.getByLabelText("Área del cliente")).toHaveValue("relacion")
  })

  it("opens Documentación first in Relación and links the Drive folder from the header", async () => {
    mocks.summary.mockResolvedValue({ ...summary, client: { ...summary.client, drive_url: "https://drive.google.com/drive/folders/1" } })
    show("documentacion")
    expect(await screen.findByText("ClientDocsTab")).toBeInTheDocument()
    expect(screen.getByLabelText("Área del cliente")).toHaveValue("relacion")
    expect(screen.getByRole("link", { name: "Drive" })).toHaveAttribute("href", "https://drive.google.com/drive/folders/1")
  })

  it("offers to add the Drive folder only to who can write the client", async () => {
    const view = show("ficha")
    await userEvent.click(await screen.findByRole("button", { name: "Añadir Drive" }))
    expect(await screen.findByText("ClientDocsTab")).toBeInTheDocument()
    view.unmount()
    mocks.writePermissions = new Set()
    show("contexto")
    expect(await screen.findByText("FichaTab")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Añadir Drive" })).not.toBeInTheDocument()
  })

  it("shows Control SEO in Resultados when the client has a Search Console property", async () => {
    mocks.summary.mockResolvedValue({ ...summary, client: { ...summary.client, gsc_url: "sc-domain:acme.com" } })
    show("control_seo")
    expect(await screen.findByText("ControlSeoTab")).toBeInTheDocument()
    expect(screen.getByLabelText("Área del cliente")).toHaveValue("outputs")
    const sections = screen.getByLabelText("Sección del área")
    expect(within(sections).getByRole("option", { name: "Control SEO" })).toBeInTheDocument()
    // The Engine se retiró: no hay pestaña de Engine.
    expect(within(sections).queryByRole("option", { name: /Engine/ })).not.toBeInTheDocument()
    expect(within(sections).queryByRole("option", { name: "SEO" })).not.toBeInTheDocument()
    // Sin propiedad todavía, el enlace del estado vacío lleva a Configuración.
    await userEvent.click(screen.getByRole("button", { name: "Ir a configuración" }))
    expect(await screen.findByText("Settings")).toBeInTheDocument()
  })

  it("sends old ?tab=seo links (the retired Engine tab) to the overview", async () => {
    mocks.summary.mockResolvedValue({ ...summary, client: { ...summary.client, gsc_url: "sc-domain:acme.com" } })
    show("seo")
    expect(await screen.findByText("VistaGeneral")).toBeInTheDocument()
    expect(screen.getByLabelText("Área del cliente")).toHaveValue("resumen")
    expect(screen.queryByRole("button", { name: /Engine/ })).not.toBeInTheDocument()
  })

  it("links an active client without a site to the new Engine home", async () => {
    show("ficha")
    const link = await screen.findByRole("link", { name: "Abrir en Engine" })
    expect(link).toHaveAttribute("href", "https://engine.magnifytools.com/")
    expect(link).toHaveAttribute("target", "_blank")
    expect(link).toHaveAttribute("rel", "noopener noreferrer")
  })

  it("opens the client in Engine by the registrable domain of its Search Console property", async () => {
    mocks.summary.mockResolvedValue({
      ...summary,
      client: { ...summary.client, gsc_url: "sc-domain:fitgeneration.es", website: "https://otra-web.com/" },
    })
    show("ficha")
    const link = await screen.findByRole("link", { name: "Abrir en Engine" })
    expect(link).toHaveAttribute("href", "https://engine.magnifytools.com/?domain=fitgeneration.es")
  })

  it("falls back to the website when there is no Search Console property", async () => {
    mocks.summary.mockResolvedValue({
      ...summary,
      client: { ...summary.client, gsc_url: null, website: "https://www.sage.com/es-es/" },
    })
    show("ficha")
    const link = await screen.findByRole("link", { name: "Abrir en Engine" })
    expect(link).toHaveAttribute("href", "https://engine.magnifytools.com/?domain=sage.com")
  })

  it("opens the linked Engine client by its engine_url and shows the SEO · Engine card", async () => {
    const engineUrl = "https://engine.magnifytools.com/?client=7a83db12-0000-4000-8000-000000000001"
    mocks.summary.mockResolvedValue({
      ...summary,
      client: { ...summary.client, gsc_url: "sc-domain:fitgeneration.es",
                engine_client_id: "7a83db12-0000-4000-8000-000000000001", engine_url: engineUrl },
    })
    show("ficha")
    const link = await screen.findByRole("link", { name: "Abrir en Engine" })
    expect(link).toHaveAttribute("href", engineUrl)
    expect(screen.getByText("SEO · Engine")).toBeInTheDocument()
  })

  it("keeps the ?domain= link and no Engine card while the client is not linked", async () => {
    mocks.summary.mockResolvedValue({ ...summary, client: { ...summary.client, website: "https://acme.es/", engine_client_id: null, engine_url: null } })
    show("ficha")
    const link = await screen.findByRole("link", { name: "Abrir en Engine" })
    expect(link).toHaveAttribute("href", "https://engine.magnifytools.com/?domain=acme.es")
    expect(screen.queryByText("SEO · Engine")).not.toBeInTheDocument()
  })

  it("does not link a former client to Engine", async () => {
    mocks.summary.mockResolvedValue({ ...summary, client: { ...summary.client, status: "finished" } })
    show("ficha")
    expect(await screen.findByText("VistaGeneral")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Abrir en Engine" })).not.toBeInTheDocument()
  })

  it("hides Control SEO without a Search Console property, even from a saved URL", async () => {
    show("control_seo")
    expect(await screen.findByLabelText("Área del cliente")).toHaveValue("resumen")
    expect(screen.queryByText("ControlSeoTab")).not.toBeInTheDocument()
    expect(screen.queryByRole("option", { name: "Control SEO" })).not.toBeInTheDocument()
  })

  it("opens client settings from the header gear", async () => {
    show("ficha")
    await screen.findByText("VistaGeneral")
    await userEvent.click(screen.getByRole("button", { name: "Ajustes del cliente" }))
    expect(await screen.findByText("Settings")).toBeInTheDocument()
  })
})
