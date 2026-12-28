import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import UsersPage from "./users-page"

const api = vi.hoisted(() => ({ list: vi.fn(), permissions: vi.fn(), updatePermissions: vi.fn(), impact: vi.fn(), update: vi.fn(), create: vi.fn(), clients: vi.fn() }))
vi.mock("@/lib/api", () => ({ usersApi: { list: api.list, getAccess: api.permissions, updateAccess: api.updatePermissions, deactivationImpact: api.impact, update: api.update, create: api.create }, clientsApi: { listAll: api.clients } }))
vi.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: { id: 1, role: "admin" } }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const user = (id: number, name: string) => ({ id, full_name: name, short_name: name, email: `${id}@test.local`, role: "member", is_active: true, hourly_rate: null, job_title: null, locality: null })
const team = (permissions: { module: string; can_read: boolean; can_write: boolean }[]) => ({ client_ids: null, permissions })
const page = (items: ReturnType<typeof user>[]) => ({ items, total: items.length, page: 1, page_size: 25 })

function show(client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })) {
  return { client, ...render(<QueryClientProvider client={client}><UsersPage /></QueryClientProvider>) }
}

describe("UsersPage safe reads", () => {
  beforeEach(() => { vi.clearAllMocks(); api.list.mockResolvedValue(page([])); api.permissions.mockResolvedValue(team([])); api.clients.mockResolvedValue([{ id: 1, name: "Cliente Uno", status: "active" }, { id: 2, name: "Cliente Dos", status: "active" }, { id: 3, name: "Cliente Antiguo", status: "finished" }]); api.impact.mockResolvedValue({ open_tasks: 0, portfolio_projects: 0 }) })

  it("shows operational impact and requires confirmation before revoking access", async () => {
    api.list.mockResolvedValue(page([user(2, "Ana")]))
    api.impact.mockResolvedValue({ open_tasks: 3, portfolio_projects: 2 })
    api.update.mockResolvedValue({ ...user(2, "Ana"), is_active: false })
    show()
    await screen.findAllByText("Ana")
    await userEvent.click(screen.getAllByRole("button", { name: "Desactivar" })[0])
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("3 tareas abiertas y 2 proyectos en cartera"))
    expect(screen.getByRole("link", { name: "Tareas" })).toHaveAttribute("href", "/tasks?view=all&assigned=2")
    expect(screen.getByRole("link", { name: "Proyectos" })).toHaveAttribute("href", "/projects?owner=2")
    expect(api.update).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }))
    expect(api.update).not.toHaveBeenCalled()
    await userEvent.click(screen.getAllByRole("button", { name: "Desactivar" })[0])
    await userEvent.click(await screen.findByRole("button", { name: "Confirmar desactivación" }))
    await waitFor(() => expect(api.update).toHaveBeenCalledWith(2, { is_active: false }))
  })

  it("reactivates an inactive member with an explicit confirmation", async () => {
    api.list.mockResolvedValue(page([{ ...user(2, "Ana"), is_active: false }]))
    api.update.mockResolvedValue(user(2, "Ana"))
    show()
    await screen.findAllByText("Ana")
    await userEvent.click(screen.getAllByRole("button", { name: "Reactivar" })[0])
    expect(api.impact).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: "Confirmar reactivación" }))
    await waitFor(() => expect(api.update).toHaveBeenCalledWith(2, { is_active: true }))
  })

  it("identifies the invitation password as a new password", async () => {
    show()
    await userEvent.click(await screen.findByRole("button", { name: /Invitar miembro/i }))
    expect(screen.getByLabelText("Contraseña inicial")).toHaveAttribute("autocomplete", "new-password")
  })

  it("hides cached users after refresh failure and restores only a fresh result", async () => {
    api.list.mockResolvedValueOnce(page([user(2, "Ana anterior")]))
    const { client } = show()
    expect((await screen.findAllByText("Ana anterior")).length).toBeGreaterThan(0)
    api.list.mockRejectedValueOnce({ response: { status: 503 } })
    await act(async () => { await client.invalidateQueries({ queryKey: ["users"] }) })
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo cargar el equipo")
    expect(screen.queryByText("Ana anterior")).not.toBeInTheDocument()
    api.list.mockResolvedValueOnce(page([user(3, "Bea nueva")]))
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect((await screen.findAllByText("Bea nueva")).length).toBeGreaterThan(0)
  })

  it("does not resurrect a denied user list after remount and a later 503", async () => {
    api.list.mockResolvedValueOnce(page([user(2, "Dato restringido")]))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    show(client)
    expect((await screen.findAllByText("Dato restringido")).length).toBeGreaterThan(0)
    api.list.mockRejectedValueOnce({ response: { status: 403 } })
    await act(async () => { await client.invalidateQueries({ queryKey: ["users"] }) })
    expect(await screen.findByRole("alert")).toBeInTheDocument()
    cleanup()
    api.list.mockRejectedValueOnce({ response: { status: 503 } })
    show(client)
    expect(await screen.findByRole("alert")).toBeInTheDocument()
    expect(screen.queryByText("Dato restringido")).not.toBeInTheDocument()
  })

  it("never exposes A permissions while B is denied and enables save only after B succeeds", async () => {
    api.list.mockResolvedValue(page([user(2, "Ana"), user(3, "Bea")]))
    api.permissions.mockImplementation((id: number) => id === 2
      ? Promise.resolve(team([{ module: "clients", can_read: true, can_write: true }]))
      : Promise.reject({ response: { status: 403 } }))
    show()
    await screen.findAllByText("Ana")
    await userEvent.click(screen.getAllByRole("button", { name: "Permisos" })[0])
    expect((await screen.findAllByRole("checkbox", { name: "Leer" }))[1]).toBeChecked()
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }))
    await userEvent.click(screen.getAllByRole("button", { name: "Permisos" })[1])
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudieron cargar los permisos")
    expect(screen.queryByRole("checkbox", { name: "Leer" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Guardar permisos" })).not.toBeInTheDocument()
    api.permissions.mockResolvedValueOnce(team([{ module: "tasks", can_read: true, can_write: false }]))
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    await waitFor(() => expect(screen.getAllByRole("checkbox", { name: "Leer" })[3]).toBeChecked())
    expect(screen.getByRole("button", { name: "Guardar permisos" })).toBeEnabled()
  })

  it("does not resend permissions for removed modules when saving", async () => {
    api.list.mockResolvedValue(page([user(2, "Ana")]))
    api.permissions.mockResolvedValue(team([
      { module: "clients", can_read: true, can_write: true },
      { module: "billing", can_read: true, can_write: false },
    ]))
    api.updatePermissions.mockResolvedValue(team([]))
    show()
    await screen.findAllByText("Ana")
    await userEvent.click(screen.getAllByRole("button", { name: "Permisos" })[0])
    await screen.findAllByRole("checkbox", { name: "Leer" })
    await userEvent.click(screen.getByRole("button", { name: "Guardar permisos" }))
    await waitFor(() => expect(api.updatePermissions).toHaveBeenCalledWith(2, team([
      { module: "clients", can_read: true, can_write: true },
    ])))
  })

  it("limits a person to some clients and only the functions prepared for it", async () => {
    api.list.mockResolvedValue(page([user(2, "Ana")]))
    api.permissions.mockResolvedValue(team([
      { module: "clients", can_read: true, can_write: true },
      { module: "timesheet", can_read: true, can_write: true },
    ]))
    api.updatePermissions.mockResolvedValue(team([]))
    show()
    await screen.findAllByText("Ana")
    await userEvent.click(screen.getAllByRole("button", { name: "Permisos" })[0])
    await userEvent.click(await screen.findByRole("radio", { name: /Sólo algunos/ }))
    expect(screen.getByRole("button", { name: "Guardar permisos" })).toBeDisabled()
    expect(await screen.findByRole("checkbox", { name: "Cliente Dos" })).toBeInTheDocument()
    expect(screen.queryByRole("checkbox", { name: /Cliente Antiguo/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole("checkbox", { name: "Cliente Uno" }))
    await userEvent.click(within(screen.getByRole("group", { name: "Tareas" })).getByRole("checkbox", { name: "Crear y cambiar estado" }))
    await userEvent.click(screen.getByRole("button", { name: "Guardar permisos" }))
    // Métricas se queda en sólo lectura y Horas no viaja: no está entre sus funciones.
    await waitFor(() => expect(api.updatePermissions).toHaveBeenCalledWith(2, { client_ids: [1], permissions: [
      { module: "clients", can_read: true, can_write: false },
      { module: "tasks", can_read: true, can_write: true },
    ] }))
  })

  it("invites a person already limited to a client, in one step", async () => {
    api.create.mockResolvedValue(user(9, "Persona Externa"))
    show()
    await userEvent.click(await screen.findByRole("button", { name: /Invitar miembro/i }))
    await userEvent.type(screen.getByLabelText("Nombre completo"), "Persona Externa")
    await userEvent.type(screen.getByLabelText("Email"), "externa@cliente.test")
    await userEvent.click(screen.getByRole("button", { name: "Generar" }))
    await userEvent.click(screen.getByRole("radio", { name: /Sólo algunos/ }))
    expect(screen.queryByLabelText("Rol")).not.toBeInTheDocument()
    await userEvent.click(await screen.findByRole("checkbox", { name: "Cliente Uno" }))
    await userEvent.click(within(screen.getByRole("group", { name: "Reportes" })).getByRole("checkbox", { name: "Leer" }))
    await userEvent.click(screen.getByRole("button", { name: "Invitar" }))
    await waitFor(() => expect(api.create).toHaveBeenCalled())
    expect(api.create.mock.calls[0][0]).toMatchObject({ role: "member", client_ids: [1], permissions: [{ module: "digests", can_read: true, can_write: false }] })
    expect(api.create.mock.calls[0][0].password).toHaveLength(16)
  })

  it("shows who has limited access in the list", async () => {
    api.list.mockResolvedValue(page([{ ...user(2, "Ana"), client_limited: true, limited_client_ids: [1] } as ReturnType<typeof user>]))
    show()
    expect((await screen.findAllByText("Sólo 1 cliente")).length).toBeGreaterThan(0)
  })
})
