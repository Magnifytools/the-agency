import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { beforeEach, expect, it, vi } from "vitest"
import { APP_NEWS } from "@/lib/app-news"
import { NotificationBell } from "./notification-bell"

const api = vi.hoisted(() => ({ list: vi.fn(), unread: vi.fn(), read: vi.fn(), readAll: vi.fn(), generate: vi.fn(), incidents: vi.fn(), count: vi.fn(), decide: vi.fn(), canRead: vi.fn() }))
vi.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: { id: 7 }, hasPermission: (module: string) => api.canRead(module) }) }))
vi.mock("@/lib/api", () => ({
  notificationsApi: { list: api.list, unreadCount: api.unread, markRead: api.read, markAllRead: api.readAll, generateChecks: api.generate },
  api: { get: vi.fn(), post: vi.fn() },
}))
vi.mock("@/lib/incidents-api", async importOriginal => ({
  ...await importOriginal<object>(),
  incidentsApi: { list: api.incidents, count: api.count, decide: api.decide },
}))

beforeEach(() => {
  vi.clearAllMocks()
  api.canRead.mockReturnValue(true)
  api.count.mockResolvedValue({ count: 1 })
  api.unread.mockResolvedValue({ count: 2 })
  api.list.mockResolvedValue([])
  api.incidents.mockResolvedValue({ items: [{ id: 41, revision: 1, state: "active", severity: "warning", title: "Revisar espera", message: "Esperamos respuesta", href: "/tasks?task=8" }], next_cursor: null })
})

function show(onNavigate?: () => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><MemoryRouter><NotificationBell onNavigate={onNavigate} /><Routes><Route path="/tasks" element={<p>Tarea abierta</p>} /></Routes></MemoryRouter></QueryClientProvider>)
}

it("opens canonical incidents without producing checks or marking them read", async () => {
  const closeAccount = vi.fn()
  show(closeAccount)
  const user = userEvent.setup()
  await user.click(screen.getByRole("button", { name: "Alertas y actividad" }))
  expect(await screen.findByText("Revisar espera")).toBeInTheDocument()
  expect(screen.getByLabelText("1 alertas pendientes")).toBeInTheDocument()
  expect(api.generate).not.toHaveBeenCalled()
  await user.click(screen.getByRole("link", { name: /Revisar espera/ }))
  expect(await screen.findByText("Tarea abierta")).toBeInTheDocument()
  expect(api.read).not.toHaveBeenCalled()
  expect(api.decide).not.toHaveBeenCalled()
  expect(closeAccount).toHaveBeenCalledOnce()
})

it("distinguishes failed activity reads from an empty inbox and supports keyboard close", async () => {
  api.list.mockRejectedValueOnce(new Error("offline"))
  show()
  const user = userEvent.setup()
  const trigger = screen.getByRole("button", { name: "Alertas y actividad" })
  await user.click(trigger)
  await user.click(screen.getByRole("button", { name: /Actividad/ }))
  expect(await screen.findByText(/No se pudo cargar la actividad/)).toBeInTheDocument()
  expect(screen.queryByText("Sin actividad reciente.")).not.toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "Reintentar" }))
  expect(await screen.findByText("Sin actividad reciente.")).toBeInTheDocument()
  await user.keyboard("{Escape}")
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  expect(trigger).toHaveFocus()
})

it("sin alertas, las novedades sin leer se ven en la campana y abren Actividad", async () => {
  api.count.mockResolvedValue({ count: 0 })
  api.unread.mockResolvedValue({ count: 3 })
  api.list.mockResolvedValue([{ id: 5, title: "Te han asignado una tarea", message: null, is_read: false, link_url: null, created_at: new Date().toISOString() }])
  show()
  expect(await screen.findByLabelText("3 novedades sin leer")).toBeInTheDocument()
  await userEvent.click(screen.getByRole("button", { name: "Alertas y actividad" }))
  expect(await screen.findByText("Te han asignado una tarea")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Actividad (3)" })).toHaveAttribute("aria-pressed", "true")
})

it("con alertas, manda el contador de alertas y no el punto de novedades", async () => {
  show()
  expect(await screen.findByLabelText("1 alertas pendientes")).toBeInTheDocument()
  expect(screen.queryByLabelText(/novedades sin leer/)).not.toBeInTheDocument()
})

it("la pestaña Novedades guarda el historial y deja releer cada una", async () => {
  show()
  const user = userEvent.setup()
  const trigger = screen.getByRole("button", { name: "Alertas y actividad" })
  await user.click(trigger)
  await user.click(screen.getByRole("button", { name: "Novedades" }))
  const roadmap = APP_NEWS.find(n => n.id === "2026-12-hoja-de-ruta")!
  for (const item of APP_NEWS) expect(screen.getByText(item.title)).toBeInTheDocument()
  expect(screen.getAllByText("17 de diciembre de 2026").length).toBeGreaterThan(0)
  await user.click(screen.getByRole("button", { name: new RegExp(roadmap.title) }))
  expect(screen.getByRole("dialog")).toHaveTextContent(roadmap.items[0].body)
  await user.click(screen.getByRole("button", { name: "Entendido" }))
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
})

it("Novedades no enseña las de módulos que la persona no puede leer", async () => {
  api.canRead.mockImplementation((module: string) => module !== "projects")
  show()
  const user = userEvent.setup()
  await user.click(screen.getByRole("button", { name: "Alertas y actividad" }))
  await user.click(screen.getByRole("button", { name: "Novedades" }))
  expect(screen.getByText(/ficha de Google Business/, { selector: "p.font-medium" })).toBeInTheDocument()
  expect(screen.queryByText(/hoja de ruta/)).not.toBeInTheDocument()
})
