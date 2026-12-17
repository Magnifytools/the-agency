import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ProjectPhase } from "@/lib/types"
import { PastePlanDialog } from "./paste-plan-dialog"

const api = vi.hoisted(() => ({ createPlan: vi.fn() }))
vi.mock("@/lib/api", () => ({
  projectsApi: api,
  usersApi: { listAll: vi.fn().mockResolvedValue([
    { id: 2, full_name: "Ana Ruiz", short_name: "Ana", is_active: true },
    { id: 4, full_name: "Nacho Pérez", is_active: true },
  ]) },
}))
// Miércoles.
vi.mock("@/hooks/use-business-date", () => ({ useBusinessDate: () => "2030-03-06" }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function renderDialog(props: Partial<React.ComponentProps<typeof PastePlanDialog>> = {}) {
  const onOpenChange = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <PastePlanDialog open onOpenChange={onOpenChange} projectId={7} clientId={1} canWriteTasks {...props} />
    </QueryClientProvider>,
  )
  return { onOpenChange }
}

const plan = `Auditoría (1 semana) @ana
- Crawl (2h)
- CWV @nacho
◆ Entrega`

describe("PastePlanDialog", () => {
  beforeEach(() => api.createPlan.mockReset())

  it("enseña la vista previa y crea todo de una vez", async () => {
    api.createPlan.mockResolvedValue({ phases: [], tasks_created: 2, tasks_scheduled: 2 })
    const { onOpenChange } = renderDialog()
    expect(screen.getByLabelText(/empieza el/)).toHaveValue("2030-03-06")
    await waitFor(() => expect(screen.getByText(/Probar con el ejemplo/)).toBeInTheDocument())
    // Esperar a las personas para que "@ana" se reconozca.
    await new Promise((r) => setTimeout(r, 0))
    fireEvent.change(screen.getByLabelText("Plan"), { target: { value: plan } })
    const preview = await screen.findByRole("region", { name: "Vista previa" })
    await waitFor(() => expect(within(preview).getByText(/· Ana Ruiz/)).toBeInTheDocument())
    expect(within(preview).getByText(/1 iniciativa, 1 hito, 2 tareas/)).toBeInTheDocument()
    expect(within(preview).getByText("Auditoría")).toBeInTheDocument()
    expect(within(preview).getByText("Entrega")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /Crear 1 iniciativa, 1 hito, 2 tareas/ }))
    await waitFor(() => expect(api.createPlan).toHaveBeenCalled())
    expect(api.createPlan).toHaveBeenCalledWith(7, [
      expect.objectContaining({
        name: "Auditoría", phase_type: "standard", start_date: "2030-03-06", due_date: "2030-03-12",
        owner_id: 2, color: "blue", distribute_tasks: true,
        tasks: [
          { title: "Crawl", assigned_to: null, estimated_minutes: 120 },
          { title: "CWV", assigned_to: 4, estimated_minutes: null },
        ],
      }),
      expect.objectContaining({ name: "Entrega", phase_type: "milestone", start_date: "2030-03-12", due_date: "2030-03-12", tasks: [] }),
    ])
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it("por defecto empieza al acabar lo que ya hay en la hoja de ruta", () => {
    const phases = [{ id: 1, due_date: "2030-03-22T00:00:00" }] as ProjectPhase[]
    renderDialog({ phases })
    // 22 es viernes: el siguiente laborable es el lunes 25.
    expect(screen.getByLabelText(/empieza el/)).toHaveValue("2030-03-25")
  })

  it("sin permiso de tareas crea sólo iniciativas e hitos", async () => {
    api.createPlan.mockResolvedValue({ phases: [], tasks_created: 0, tasks_scheduled: 0 })
    renderDialog({ canWriteTasks: false })
    fireEvent.change(screen.getByLabelText("Plan"), { target: { value: plan } })
    expect(await screen.findByText(/No puedes crear tareas/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /Crear 1 iniciativa, 1 hito$/ }))
    await waitFor(() => expect(api.createPlan).toHaveBeenCalled())
    expect(api.createPlan.mock.calls[0][1].every((p: { tasks: unknown[] }) => p.tasks.length === 0)).toBe(true)
  })

  it("sin plan no deja crear", () => {
    renderDialog()
    expect(screen.getByRole("button", { name: "Crear" })).toBeDisabled()
  })
})
