import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ProjectPhase } from "@/lib/types"
import { PhaseDialog } from "./phase-dialog"

const api = vi.hoisted(() => ({ createPhase: vi.fn(), updatePhase: vi.fn(), addPhaseTasks: vi.fn(), deletePhase: vi.fn(), distributePhase: vi.fn(), spreadPreview: vi.fn() }))
vi.mock("@/lib/api", () => ({
  projectsApi: api,
  usersApi: { listAll: vi.fn().mockResolvedValue([
    { id: 2, full_name: "Ana Ruiz", short_name: "Ana", is_active: true },
    { id: 3, full_name: "Baja", is_active: false },
  ]) },
}))
vi.mock("@/hooks/use-business-date", () => ({ useBusinessDate: () => "2030-03-04" }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function renderDialog(props: Partial<React.ComponentProps<typeof PhaseDialog>> = {}) {
  const onOpenChange = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <PhaseDialog open onOpenChange={onOpenChange} projectId={7} clientId={1} {...props} />
    </QueryClientProvider>,
  )
  return { onOpenChange }
}

describe("PhaseDialog", () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset())
    api.spreadPreview.mockRejectedValue(new Error("sin servidor"))
  })

  it("crea una iniciativa con tareas repartidas y enseña el reparto previsto", async () => {
    api.createPhase.mockResolvedValue({ id: 1, tasks_created: 3, tasks_scheduled: 3 })
    const { onOpenChange } = renderDialog()
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Migración" } })
    fireEvent.click(screen.getByRole("button", { name: "2 semanas" }))
    expect(screen.getByLabelText("Fin")).toHaveValue("2030-03-15")
    fireEvent.click(screen.getByRole("radio", { name: "Morado" }))
    await screen.findByRole("option", { name: "Ana Ruiz" })
    expect(screen.queryByRole("option", { name: /Baja/ })).toBeNull()
    fireEvent.change(screen.getByLabelText("Responsable"), { target: { value: "2" } })
    fireEvent.change(screen.getByLabelText(/una por línea/), { target: { value: "Mapa\n\nSubir 301\nRevisar" } })
    expect(screen.getByText(/Del lun, 4 mar al/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Crear" }))
    await waitFor(() => expect(api.createPhase).toHaveBeenCalled())
    expect(api.createPhase).toHaveBeenCalledWith(7, expect.objectContaining({
      name: "Migración", phase_type: "standard", start_date: "2030-03-04", due_date: "2030-03-15",
      color: "purple", owner_id: 2, show_in_week: true,
      tasks: ["Mapa", "Subir 301", "Revisar"].map((title) => ({ title, assigned_to: null, estimated_minutes: null })),
      distribute_tasks: true,
    }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it("el reparto previsto lo da el servidor (con festivos) y avisa si no cabe", async () => {
    api.spreadPreview.mockImplementation(async (_id: number, params: { due_date: string }) =>
      params.due_date < "2030-03-04" ? { days: [], problem: "La iniciativa ya ha terminado: cambia sus fechas para repartir las tareas" } : { days: ["2030-03-04", "2030-03-06"], problem: null })
    renderDialog()
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "X" } })
    fireEvent.change(screen.getByLabelText(/una por línea/), { target: { value: "a\nb" } })
    expect(await screen.findByText(/Del lun, 4 mar al mié, 6 mar/)).toBeInTheDocument()
    expect(api.spreadPreview).toHaveBeenLastCalledWith(7, expect.objectContaining({ count: 2, start_date: "2030-03-04" }))
    fireEvent.change(screen.getByLabelText("Inicio"), { target: { value: "2030-01-01" } })
    fireEvent.change(screen.getByLabelText("Fin"), { target: { value: "2030-02-01" } })
    expect(await screen.findByRole("alert")).toHaveTextContent("ya ha terminado")
    expect(screen.getByRole("button", { name: "Crear" })).toBeDisabled()
  })

  it("al cambiar fechas ofrece mover sus tareas y lo envía", async () => {
    api.updatePhase.mockResolvedValue({ id: 5, tasks_moved: 2 })
    const phase = { id: 5, name: "SEO técnico", phase_type: "standard", start_date: "2030-03-04T00:00:00", due_date: "2030-03-08T00:00:00", status: "in_progress", color: "teal", owner_id: null, show_in_week: true, description: null, order_index: 0, completed_at: null, project_id: 7, created_at: "", updated_at: "" } as ProjectPhase
    renderDialog({ phase })
    expect(screen.queryByLabelText(/Mover también sus tareas/)).toBeNull()
    fireEvent.change(screen.getByLabelText("Fin"), { target: { value: "2030-03-15" } })
    expect(screen.getByLabelText(/Mover también sus tareas/)).toBeChecked()
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(api.updatePhase).toHaveBeenCalledWith(5, expect.objectContaining({ due_date: "2030-03-15", move_tasks: true })))
  })

  it("las tareas escritas llevan @persona y estimación", async () => {
    api.createPhase.mockResolvedValue({ id: 1, tasks_created: 2, tasks_scheduled: 2 })
    renderDialog()
    await screen.findByRole("option", { name: "Ana Ruiz" })
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Contenidos" } })
    fireEvent.change(screen.getByLabelText(/una por línea/), { target: { value: "Briefing @ana (1h30)\nRedactar @pepe" } })
    expect(screen.getByText(/2 tareas: 1 con persona, 1 con estimación/)).toBeInTheDocument()
    expect(screen.getByText(/No encuentro a «@pepe»/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Crear" }))
    await waitFor(() => expect(api.createPhase).toHaveBeenCalledWith(7, expect.objectContaining({
      tasks: [
        { title: "Briefing", assigned_to: 2, estimated_minutes: 90 },
        { title: "Redactar", assigned_to: null, estimated_minutes: null },
      ],
    })))
  })

  it("al editar se añaden tareas en texto después de guardar las fechas", async () => {
    api.updatePhase.mockResolvedValue({ id: 5, tasks_moved: 0 })
    api.addPhaseTasks.mockResolvedValue({ phase_id: 5, created: 2, scheduled: 2, first_day: "2030-03-04", last_day: "2030-03-07" })
    const phase = { id: 5, name: "SEO técnico", phase_type: "standard", start_date: "2030-03-04T00:00:00", due_date: "2030-03-08T00:00:00", status: "in_progress", color: "teal", owner_id: null, show_in_week: true, description: null, order_index: 0, completed_at: null, project_id: 7, created_at: "", updated_at: "" } as ProjectPhase
    const { onOpenChange } = renderDialog({ phase })
    fireEvent.change(screen.getByLabelText("Añadir tareas (una por línea)"), { target: { value: "- Revisar robots\n- Canonicals (30 min)" } })
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(api.addPhaseTasks).toHaveBeenCalledWith(5, {
      tasks: [
        { title: "Revisar robots", assigned_to: null, estimated_minutes: null },
        { title: "Canonicals", assigned_to: null, estimated_minutes: 30 },
      ],
      distribute: true,
    }))
    expect(api.updatePhase.mock.invocationCallOrder[0]).toBeLessThan(api.addPhaseTasks.mock.invocationCallOrder[0])
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it("un hito es un solo día y no lleva tareas", async () => {
    api.createPhase.mockResolvedValue({ id: 2 })
    renderDialog({ initialType: "milestone" })
    expect(screen.queryByLabelText(/una por línea/)).toBeNull()
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Lanzamiento" } })
    fireEvent.change(screen.getByLabelText("Fecha"), { target: { value: "2030-04-01" } })
    fireEvent.click(screen.getByRole("button", { name: "Crear" }))
    await waitFor(() => expect(api.createPhase).toHaveBeenCalledWith(7, expect.objectContaining({
      phase_type: "milestone", start_date: "2030-04-01", due_date: "2030-04-01", tasks: [],
    })))
  })

  it("no deja guardar con el fin antes del inicio", () => {
    renderDialog()
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "X" } })
    fireEvent.change(screen.getByLabelText("Fin"), { target: { value: "2030-03-01" } })
    expect(screen.getByRole("alert")).toHaveTextContent("El fin va antes del inicio")
    expect(screen.getByRole("button", { name: "Crear" })).toBeDisabled()
  })

  it("al editar ofrece repartir las tareas sin día", async () => {
    api.distributePhase.mockResolvedValue({ phase_id: 5, scheduled: 2, first_day: "2030-03-04", last_day: "2030-03-06" })
    const phase = { id: 5, name: "SEO técnico", phase_type: "standard", start_date: "2030-03-04T00:00:00", due_date: "2030-03-08T00:00:00", status: "in_progress", color: "teal", owner_id: null, show_in_week: true, description: null, order_index: 0, completed_at: null, project_id: 7, created_at: "", updated_at: "" } as ProjectPhase
    renderDialog({ phase, unscheduledOpenTasks: 2 })
    expect(screen.getByLabelText("Inicio")).toHaveValue("2030-03-04")
    fireEvent.click(screen.getByRole("button", { name: /Repartir/ }))
    await waitFor(() => expect(api.distributePhase).toHaveBeenCalledWith(5))
  })

  it("en solo lectura no se puede cambiar nada", () => {
    const phase = { id: 5, name: "SEO técnico", phase_type: "standard", start_date: null, due_date: "2030-03-08T00:00:00", status: "pending", order_index: 0, description: null, completed_at: null, project_id: 7, created_at: "", updated_at: "" } as ProjectPhase
    renderDialog({ phase, readOnly: true })
    expect(screen.getByLabelText("Nombre")).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Guardar" })).toBeNull()
    expect(screen.queryByRole("button", { name: /Eliminar/ })).toBeNull()
  })
})
