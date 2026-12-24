import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { beforeEach, expect, it, vi } from "vitest"
import { ClientPortfolio } from "./client-portfolio"

const api = vi.hoisted(() => ({ portfolio: vi.fn(), searchPanel: vi.fn(), update: vi.fn() }))
vi.mock("@/lib/api", () => ({ clientStatusApi: { portfolio: api.portfolio, searchPanel: api.searchPanel }, usersApi: { update: api.update } }))
const auth = vi.hoisted(() => ({ user: null as unknown, refreshUser: vi.fn(async () => undefined) }))
vi.mock("@/context/auth-context", () => ({ useAuth: () => auth }))
const toast = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const row = (client_id: number, client_name: string, extra = {}) => ({
  client_id, client_name, status: "ok", reasons: [], seo: null, digests: [], digest: null, tasks: null, month: null, ...extra,
})
const step = (extra: Record<string, unknown>) => ({
  kind: "overdue", title: "Publicar catálogo", task_id: 88, owner: "Marta", owner_visible: true, date: "2026-12-20",
  waiting_for: null, blocked_by: { id: 87, title: "Aprobar catálogo" }, ...extra,
})
const figures = (clicks: number, change: number, trend: string) => ({
  start: "2026-11-24", as_of: "2026-12-21", clicks, clicks_previous: 1000, clicks_change_pct: change, impressions: 20000,
  impressions_change_pct: 3, ctr: 0.031, ctr_change: -0.31, position: 8.3, position_change: 0.7, trend, better_days: 5,
  clicks_series: Array(28).fill(3), impressions_series: Array(28).fill(9),
})
const item = (client_id: number, search: unknown, site_url: string | null = `sc-domain:web${client_id}.es`) =>
  ({ client_id, site_url, website: null, stale: false, search })

function Url() { return <output data-testid="url">{useLocation().search}</output> }
function show(url = "/clients") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}><ClientPortfolio cohort="all" /><Url /></MemoryRouter>
    </QueryClientProvider>,
  )
}
const cards = () => screen.getAllByRole("article").map((card) => card.getAttribute("aria-label"))

beforeEach(() => {
  vi.clearAllMocks()
  auth.user = { id: 7, preferences: { news_seen: "x" } }
  api.update.mockResolvedValue({})
  api.portfolio.mockResolvedValue([
    row(1, "Urgente", { status: "act", reasons: ["3 tareas vencidas", "El informe mensual está atrasado"], next_step: step({}), tasks: { overdue: 3, waiting: 0, followups_late: 0 }, month: { hours: 12.5 } }),
    row(2, "Sube"), row(3, "Cae"), row(4, "Sin web"),
  ])
  api.searchPanel.mockResolvedValue({
    days: 28,
    items: [item(1, figures(300, 1, "stable")), item(2, figures(2120, 14.2, "up")), item(3, figures(500, -50, "drop_alert")), item(4, null, null)],
  })
})

it("una tarjeta por cliente con su trabajo delante y sus cifras detrás", async () => {
  show("/clients?orden=drops")
  await screen.findByText("2120")
  expect(cards()).toEqual(["Cae", "Urgente", "Sube", "Sin web"])
  const falling = screen.getByRole("article", { name: "Cae" })
  expect(falling).toHaveTextContent("web3.es")
  expect(falling).toHaveTextContent("Caída")
  expect(falling).toHaveTextContent("-50,0 %")
  expect(falling).toHaveTextContent("Mejor que el periodo anterior en 5 de 28 días")
  expect(within(falling).getByRole("link", { name: "Cronograma" })).toHaveAttribute("href", "/clients/3?tab=control_seo&vista=cronograma")
  expect(screen.getByRole("article", { name: "Urgente" })).toHaveTextContent("3 tareas vencidas +1Publicar catálogo · bloqueada por «Aprobar catálogo»Marta · Venció el 20 dicVer bloqueo12,5 h este mes")
  expect(within(screen.getByRole("article", { name: "Urgente" })).getByRole("link", { name: "Tareas" })).toHaveAttribute("href", "/clients/1?tab=tareas")
  expect(within(falling).queryByRole("link", { name: "Tareas" })).toBeNull() // sin lectura de tareas
  const empty = screen.getByRole("article", { name: "Sin web" })
  expect(empty).toHaveTextContent("Sin Search Console")
  expect(within(empty).queryByRole("link", { name: "Control SEO" })).toBeNull()
})

it("filtra, busca y cambia de periodo, y lo guarda en la URL", async () => {
  show()
  await screen.findByText("2120")
  await userEvent.click(screen.getByRole("button", { name: /^Con incidencias 1/ }))
  expect(cards()).toEqual(["Urgente"])
  await userEvent.click(screen.getByRole("button", { name: /^Todos 4/ }))
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Tráfico" }), await screen.findByRole("option", { name: "Bajan (1)" }))
  expect(cards()).toEqual(["Cae"])
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Tráfico" }), "all")
  await userEvent.type(screen.getByRole("searchbox"), "web2")
  expect(cards()).toEqual(["Sube"])
  await userEvent.click(screen.getByRole("button", { name: "7 días" }))
  await waitFor(() => expect(api.searchPanel).toHaveBeenLastCalledWith("all", 7))
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Ordenar" }), "name")
  expect(screen.getByTestId("url")).toHaveTextContent("?dias=7&orden=name")
})

it("el tráfico va por cliente: no hay una suma de webs distintas", async () => {
  show()
  await screen.findByText("2120")
  expect(screen.queryByRole("region", { name: "Tráfico de Google" })).toBeNull()
  expect(within(screen.getByRole("group", { name: "Periodo del tráfico" })).getAllByRole("button")).toHaveLength(3)
})

it("en modo tabla salen las mismas filas", async () => {
  show("/clients?modo=tabla&orden=clicks")
  await screen.findByText("2120")
  expect(screen.queryByRole("article")).toBeNull()
  expect(screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0].textContent)).toEqual(["Sube", "Cae", "Urgente", "Sin web"])
})

it("fijar sube la tarjeta y se guarda sin pisar las demás preferencias; si falla, vuelve", async () => {
  show()
  await screen.findByText("2120")
  await userEvent.click(screen.getByRole("button", { name: "Fijar arriba: Sube" }))
  expect(cards()[0]).toBe("Sube")
  expect(api.update).toHaveBeenCalledWith(7, { preferences: { news_seen: "x", clients_pinned: [2] } })
  api.update.mockRejectedValueOnce(new Error("offline"))
  await userEvent.click(screen.getByRole("button", { name: "Fijar arriba: Urgente" }))
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(within(screen.getByRole("region", { name: "Fijados" })).getAllByRole("article")).toHaveLength(1)
})

it("si falla el tráfico, el estado y el trabajo se siguen viendo", async () => {
  api.searchPanel.mockRejectedValue(new Error("503"))
  show()
  expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo cargar el tráfico de Google")
  expect(screen.getByRole("article", { name: "Sin web" })).toHaveTextContent("Sin cifras de Google por ahora")
  expect(screen.getByRole("article", { name: "Urgente" })).toHaveTextContent("3 tareas vencidas")
})

it("dos clics seguidos se guardan de uno en uno y queda la última selección", async () => {
  let release = () => {}
  api.update.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({}) }))
  show()
  await screen.findByText("2120")
  await userEvent.click(screen.getByRole("button", { name: "Fijar arriba: Sube" }))
  await userEvent.click(screen.getByRole("button", { name: "Fijar arriba: Cae" }))
  await userEvent.click(screen.getByRole("button", { name: "Quitar de fijados: Sube" }))
  expect(api.update).toHaveBeenCalledTimes(1)
  release()
  await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2))
  expect(api.update).toHaveBeenLastCalledWith(7, { preferences: { news_seen: "x", clients_pinned: [3] } })
})

it("varios clics en el mismo instante no pierden ninguno", async () => {
  show()
  await screen.findByText("2120")
  const buttons = ["Sube", "Cae", "Urgente"].map((name) => screen.getByRole("button", { name: `Fijar arriba: ${name}` }))
  act(() => buttons.forEach((button) => button.click()))
  await waitFor(() => expect(api.update).toHaveBeenLastCalledWith(7, { preferences: { news_seen: "x", clients_pinned: [2, 3, 1] } }))
})

it("un fallo viejo no deshace un cambio posterior", async () => {
  let fail = () => {}
  api.update.mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(new Error("offline")) }))
  show()
  await screen.findByText("2120")
  await userEvent.click(screen.getByRole("button", { name: "Fijar arriba: Sube" }))
  await userEvent.click(screen.getByRole("button", { name: "Fijar arriba: Cae" }))
  fail()
  await waitFor(() => expect(api.update).toHaveBeenLastCalledWith(7, { preferences: { news_seen: "x", clients_pinned: [2, 3] } }))
  expect(within(screen.getByRole("region", { name: "Fijados" })).getAllByRole("article")).toHaveLength(2)
  expect(toast.error).not.toHaveBeenCalled()
})

it("una web con datos parados lo dice, no cuenta como bajada y no encabeza las caídas", async () => {
  api.portfolio.mockResolvedValue([
    row(3, "Parada", { status: "watch", reasons: ["Sin datos nuevos de Google desde el 21/11/2026"], seo: { source: "search_console", clicks: 5, clicks_previous: 900, change_pct: -99, trend: "drop_alert", as_of: "2026-11-21", stale: true }, next_step: step({ kind: "seo_stale", title: null, task_id: null, blocked_by: null, owner: null, owner_visible: false, date: "2026-11-21" }) }),
    row(2, "Viva"),
  ])
  api.searchPanel.mockResolvedValue({ days: 28, items: [
    { ...item(3, { ...figures(5, -99, "drop_alert"), as_of: "2026-11-21" }), stale: true }, item(2, figures(50, -1, "stable")),
  ] })
  show("/clients?orden=drops")
  const stopped = await screen.findByRole("article", { name: "Parada" })
  await waitFor(() => expect(cards()).toEqual(["Viva", "Parada"]))
  expect(stopped).toHaveTextContent("Datos parados")
  expect(stopped).toHaveTextContent("Sin datos nuevos desde el 21 nov")
  expect(stopped).not.toHaveTextContent("Caída")
  expect(screen.getByRole("option", { name: "Bajan (0)" })).toBeInTheDocument()
  const focus = screen.getByRole("region", { name: "Necesita atención" })
  expect(focus).toHaveTextContent("Datos hasta el 21 nov")
  expect(within(focus).getByRole("link", { name: "Ver Control SEO: Parada" })).toHaveAttribute("href", "/clients/3?tab=control_seo")
})

it("la cabecera dice qué cliente pide atención, por qué, quién lo lleva y lleva a la tarea bloqueada", async () => {
  api.portfolio.mockResolvedValue([
    row(1, "Urgente", { status: "act", reasons: ["3 tareas vencidas", "El informe mensual está atrasado"], next_step: step({}) }),
    row(5, "En espera", { status: "watch", reasons: ["1 seguimiento con el cliente sin hacer"], next_step: step({ kind: "followup", title: "Catálogo", task_id: 90, owner: null, date: "2026-12-22", waiting_for: "aprobación del cliente", blocked_by: null }) }),
    row(6, "Ajeno", { status: "watch", reasons: ["El tráfico de Google baja un 9 % en 28 días"], next_step: step({ kind: "seo", title: null, task_id: null, owner: null, owner_visible: false, date: "2026-12-21", blocked_by: null }) }),
    row(2, "Bien"),
  ])
  show()
  const focus = await screen.findByRole("region", { name: "Necesita atención" })
  for (const text of ["Urgente", "Actuar", "3 tareas vencidas", "Publicar catálogo · bloqueada por «Aprobar catálogo»", "Marta", "Venció el 20 dic", "y 1 motivo más"]) expect(focus).toHaveTextContent(text)
  expect(within(focus).getByRole("link", { name: "Ver bloqueo: Urgente" })).toHaveAttribute("href", "/tasks?task=87")

  const rest = within(screen.getByRole("region", { name: "También piden atención" })).getAllByRole("listitem")
  expect(rest).toHaveLength(2)
  expect(rest[0]).toHaveTextContent("Catálogo · esperando aprobación del cliente")
  expect(rest[0]).toHaveTextContent("Sin responsableSeguimiento del 22 dic")
  // Sin permiso para saber quién lo lleva no se afirma que no haya nadie.
  expect(rest[1]).not.toHaveTextContent("Sin responsable")
  expect(within(rest[1]).getByRole("link", { name: "Ver cronograma: Ajeno" })).toHaveAttribute("href", "/clients/6?tab=control_seo&vista=cronograma")
})

it("sin incidencias lo dice, y sin señales no afirma que todo vaya bien", async () => {
  api.portfolio.mockResolvedValue([row(1, "Bien")])
  show()
  expect(await screen.findByRole("region", { name: "Necesita atención" })).toHaveTextContent("Nada pide atención")
  cleanup()
  api.portfolio.mockResolvedValue([row(1, "Nada", { status: "no_data" })])
  show()
  expect(await screen.findByRole("region", { name: "Necesita atención" })).toHaveTextContent("Sin señales que medir")
  expect(screen.queryByRole("region", { name: "También piden atención" })).toBeNull()
})
