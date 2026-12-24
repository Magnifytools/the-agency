import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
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
    row(1, "Urgente", { status: "act", reasons: ["3 tareas vencidas", "El informe mensual está atrasado"], tasks: { overdue: 3, waiting: 0, followups_late: 0 }, month: { hours: 12.5 } }),
    row(2, "Sube"), row(3, "Cae"), row(4, "Sin web"),
  ])
  api.searchPanel.mockResolvedValue({
    days: 28, total: { ...figures(9600, -18.3, "down"), sites: 3 },
    items: [item(1, figures(300, 1, "stable")), item(2, figures(2120, 14.2, "up")), item(3, figures(500, -50, "drop_alert")), item(4, null, null)],
  })
})

it("una tarjeta por cliente: caídas primero, sin Search Console al final, con sus cifras y su trabajo", async () => {
  show()
  await screen.findByRole("region", { name: "Todas las webs" })
  expect(cards()).toEqual(["Cae", "Urgente", "Sube", "Sin web"])
  const falling = screen.getByRole("article", { name: "Cae" })
  expect(falling).toHaveTextContent("web3.es")
  expect(falling).toHaveTextContent("Caída")
  expect(falling).toHaveTextContent("-50,0 %")
  expect(falling).toHaveTextContent("Mejor que el periodo anterior en 5 de 28 días")
  expect(within(falling).getByRole("link", { name: "Cronograma" })).toHaveAttribute("href", "/clients/3?tab=control_seo&vista=cronograma")
  expect(screen.getByRole("article", { name: "Urgente" })).toHaveTextContent("3 tareas vencidas · 12,5 h este mes")
  const empty = screen.getByRole("article", { name: "Sin web" })
  expect(empty).toHaveTextContent("Sin Search Console")
  expect(within(empty).queryByRole("link", { name: "Control SEO" })).toBeNull()
  expect(within(screen.getByRole("region", { name: "Necesitan atención" })).getAllByRole("listitem")).toHaveLength(1)
})

it("filtra, busca y cambia de periodo, y lo guarda en la URL", async () => {
  show()
  await screen.findByRole("region", { name: "Todas las webs" })
  await userEvent.click(screen.getByRole("button", { name: /^Bajan 1/ }))
  expect(cards()).toEqual(["Cae"])
  await userEvent.click(screen.getByRole("button", { name: /^Todos 4/ }))
  await userEvent.type(screen.getByRole("searchbox"), "web2")
  expect(cards()).toEqual(["Sube"])
  await userEvent.click(screen.getByRole("button", { name: "7 días" }))
  await waitFor(() => expect(api.searchPanel).toHaveBeenLastCalledWith("all", 7))
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Ordenar" }), "name")
  expect(screen.getByTestId("url")).toHaveTextContent("?dias=7&orden=name")
})

it("en modo tabla salen las mismas filas", async () => {
  show("/clients?modo=tabla&orden=clicks")
  await screen.findByText("2120")
  expect(screen.queryByRole("article")).toBeNull()
  expect(screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0].textContent)).toEqual(["Sube", "Cae", "Urgente", "Sin web"])
})

it("fijar sube la tarjeta y se guarda sin pisar las demás preferencias; si falla, vuelve", async () => {
  show()
  await screen.findByRole("region", { name: "Todas las webs" })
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
