import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import ClientPortalPage from "./client-portal-page"

const api = vi.hoisted(() => ({ clients: vi.fn(), projects: vi.fn(), tasks: vi.fn(), createTask: vi.fn(), setTaskStatus: vi.fn(), reports: vi.fn(), reportPdf: vi.fn() }))
const auth = vi.hoisted(() => ({ permissions: {} as Record<string, "read" | "write">, logout: vi.fn() }))
vi.mock("@/lib/client-portal-api", () => ({ clientPortalApi: api }))
vi.mock("@/context/auth-context", () => ({ useAuth: () => ({
  user: { id: 9, full_name: "Persona Externa", client_limited: true }, logout: auth.logout,
  hasPermission: (module: string, write?: boolean) => write ? auth.permissions[module] === "write" : !!auth.permissions[module],
}) }))
vi.mock("@/components/clients/metrics/metrics-tab", () => ({ MetricsTab: ({ client, external }: { client: { name: string }; external?: boolean }) => <p>Métricas de {client.name} {external && "(externa)"}</p> }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const client = (id: number, name: string) => ({ id, name, website: null, report_profile: null })
const task = (over: object) => ({ id: 1, title: "Revisar textos", description: null, status: "in_progress", scheduled_date: null, due_date: null, completed_at: null, project: null, assignee: null, ...over })

function show(url = "/") {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[url]}><ClientPortalPage /></MemoryRouter></QueryClientProvider>)
}

describe("ClientPortalPage", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.permissions = { clients: "read", projects: "read" }
    api.clients.mockResolvedValue([client(1, "Cliente Uno")])
    api.projects.mockResolvedValue([])
    api.tasks.mockResolvedValue([])
  })

  it("enseña sólo las funciones que le han dado", async () => {
    show()
    const nav = await screen.findByRole("navigation", { name: "Secciones" })
    expect(within(nav).getAllByRole("button").map((b) => b.textContent)).toEqual(["Métricas", "Proyectos"])
    expect(screen.getByText("Métricas de Cliente Uno (externa)")).toBeInTheDocument()
    expect(screen.queryByLabelText("Cliente")).not.toBeInTheDocument()
  })

  it("no abre por la URL una función ni un cliente que no tiene", async () => {
    show("/?seccion=tareas&cliente=77")
    expect(await screen.findByRole("heading", { name: "Cliente Uno" })).toBeInTheDocument()
    expect(screen.getByText(/Métricas de Cliente Uno/)).toBeInTheDocument()
    expect(api.tasks).not.toHaveBeenCalled()
  })

  it("con varios clientes deja cambiar de uno a otro", async () => {
    api.clients.mockResolvedValue([client(1, "Cliente Uno"), client(2, "Cliente Dos")])
    show("/?seccion=proyectos")
    await userEvent.selectOptions(await screen.findByLabelText("Cliente"), "2")
    expect(await screen.findByRole("heading", { name: "Cliente Dos" })).toBeInTheDocument()
    await waitFor(() => expect(api.projects).toHaveBeenLastCalledWith(2))
  })

  it("lo dice cuando ya no tiene ningún cliente", async () => {
    api.clients.mockResolvedValue([])
    show()
    expect(await screen.findByRole("heading", { name: /no tienes nada que ver/ })).toBeInTheDocument()
  })

  it("leer tareas no deja tocarlas", async () => {
    auth.permissions = { tasks: "read" }
    api.tasks.mockResolvedValue([task({})])
    show()
    expect(await screen.findByText("Revisar textos")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Nueva tarea/ })).not.toBeInTheDocument()
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument()
  })

  it("con permiso crea tareas y cambia el estado, pero «En espera» no se elige", async () => {
    auth.permissions = { tasks: "write" }
    api.tasks.mockResolvedValue([task({ status: "waiting" })])
    api.setTaskStatus.mockResolvedValue(task({ status: "completed" }))
    api.createTask.mockResolvedValue(task({ id: 2 }))
    show()
    const select = await screen.findByLabelText("Estado de Revisar textos")
    expect(within(select).getByRole("option", { name: "En espera" })).toBeDisabled()
    await userEvent.selectOptions(select, "completed")
    await waitFor(() => expect(api.setTaskStatus).toHaveBeenCalledWith(1, 1, "completed"))
    await userEvent.click(screen.getByRole("button", { name: /Nueva tarea/ }))
    await userEvent.type(screen.getByLabelText("Qué hay que hacer"), "Cambiar el banner")
    await userEvent.click(screen.getByRole("button", { name: "Crear tarea" }))
    await waitFor(() => expect(api.createTask).toHaveBeenCalledWith(1, { title: "Cambiar el banner" }))
  })
})
