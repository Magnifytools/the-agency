import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"

import type { Client, ClientMetricsSummary } from "@/lib/types"
import { MetricsTab } from "./metrics-tab"

const mocks = vi.hoisted(() => ({ summary: vi.fn(), analytics: vi.fn(), pagespeed: vi.fn() }))
vi.mock("@/lib/api", () => ({ clientMetricsApi: mocks }))
vi.mock("recharts", () => {
  const Box = ({ children }: { children?: unknown }) => <div>{children as never}</div>
  return { ResponsiveContainer: Box, AreaChart: Box, Area: () => null, CartesianGrid: () => null, XAxis: () => null, YAxis: () => null, Tooltip: () => null }
})

const client = { id: 7, name: "Acme", report_profile: "local", website: "acme.es" } as unknown as Client

const period = {
  preset: "28d" as const, natural_month: false,
  current: { start: "2026-11-05", end: "2026-12-02", days: 28 },
  previous: { start: "2026-10-08", end: "2026-11-04", days: 28 },
  year_ago: { start: "2025-11-06", end: "2025-12-03", days: 28 },
}

const ok: ClientMetricsSummary = {
  client_id: 7,
  profile: "local",
  period,
  key_metrics: [
    { key: "clicks", label: "Clics desde Google", source: "search", unit: "number", lower_is_better: false,
      value: 1200, previous: 1000, year_ago: null, change: 20, year_change: null, change_kind: "pct" },
    { key: "position", label: "Posición media", source: "search", unit: "position", lower_is_better: true,
      value: 7.2, previous: 8.4, year_ago: 9, change: -1.2, year_change: -1.8, change_kind: "points" },
  ],
  search: {
    status: "ok", site_url: "sc-domain:acme.es", last_data_date: "2026-12-02", complete: true,
    current: { clicks: 1200, impressions: 40000, ctr: 3, position: 7.2 },
    previous: { clicks: 1000, impressions: 38000, ctr: 2.63, position: 8.4 },
    year_ago: null,
    series: [],
    detail: {
      available: true, previous_available: true,
      queries: [{ key: "fontanero madrid", label: "fontanero madrid", clicks: 300, impressions: 2000, position: 3.1, previous_clicks: 200, clicks_change_pct: 50 }],
      pages: [],
      brand: { brand_clicks: 400, generic_clicks: 600, identified_clicks: 1000, hidden_clicks: 200 },
    },
  },
  analytics: { status: "no_property" },
  business_profile: { status: "not_linked" },
}

const totals = (calls: number) => ({
  impressions: 900, impressions_search: 300, impressions_maps: 600, impressions_mobile: 700, calls, directions: 40,
  website_clicks: 25, conversations: 0, bookings: 0, food_orders: 0, food_menu_clicks: 7, actions: calls + 65,
})

function show(c: Client = client) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={queryClient}><MetricsTab client={c} onOpenSettings={() => {}} /></QueryClientProvider>)
}

beforeEach(() => vi.clearAllMocks())

it("pinta las métricas clave con su cambio y la búsqueda de Google", async () => {
  mocks.summary.mockResolvedValue(ok)
  show()
  expect(await screen.findByText("Clics desde Google")).toBeInTheDocument()
  expect(mocks.summary).toHaveBeenCalledWith(7, { preset: "28d" })
  const metrics = screen.getByLabelText("Métricas clave")
  expect(metrics).toHaveTextContent("1.200")
  expect(metrics).toHaveTextContent("+20,0%")
  // La posición baja = mejora: el cambio sale en verde.
  expect(screen.getByText("-1,2")).toHaveClass("text-green-600")
  expect(screen.getByText("fontanero madrid")).toBeInTheDocument()
  expect(screen.getByText(/400 de marca y 600 genéricas/)).toBeInTheDocument()
  // Local sin ficha enlazada: lo dice y lleva a Ajustes; GA4 sin propiedad lo explica.
  expect(screen.getByText("Ficha de Google Business")).toBeInTheDocument()
  expect(screen.getByText(/Sin ficha enlazada/)).toBeInTheDocument()
  expect(screen.getByText(/Sin propiedad de GA4/)).toBeInTheDocument()
  // Sin GA4 no se pregunta en vivo; PageSpeed sólo al pulsar.
  expect(mocks.analytics).not.toHaveBeenCalled()
  expect(mocks.pagespeed).not.toHaveBeenCalled()
})

it("pinta la ficha de Google con sus cifras y búsquedas", async () => {
  const onOpenSettings = vi.fn()
  mocks.summary.mockResolvedValue({
    ...ok,
    business_profile: {
      status: "ok", locations: [{ location_name: "locations/1", title: "Cigarral Hotel", address: null, error_code: null }],
      pending_locations: 0, last_data_date: "2026-12-02", complete: true,
      current: totals(30), previous: totals(15), year_ago: null, series: [], by_location: [],
      keywords: { month: "2026-11-01", total: 2, has_previous: true, rows: [
        { keyword: "cigarral toledo", impressions: 120, threshold: null, previous: 100 },
        { keyword: "boda toledo", impressions: null, threshold: 15, previous: null },
      ] },
    },
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={queryClient}><MetricsTab client={client} onOpenSettings={onOpenSettings} /></QueryClientProvider>)
  expect(await screen.findByText("Cigarral Hotel")).toBeInTheDocument()
  expect(screen.getByText("Llamadas")).toBeInTheDocument()
  expect(screen.getByText("+100,0%")).toBeInTheDocument()
  // Sólo las opcionales que el negocio usa: menú sí, reservas no.
  expect(screen.getByText("Clics al menú")).toBeInTheDocument()
  expect(screen.queryByText("Reservas")).not.toBeInTheDocument()
  expect(screen.getByText(/Búsquedas con las que se vio · noviembre de 2026/)).toBeInTheDocument()
  expect(screen.getByText("< 15")).toBeInTheDocument()
})

it("sin ficha enlazada lleva a su tarjeta de Ajustes", async () => {
  const onOpenSettings = vi.fn()
  mocks.summary.mockResolvedValue(ok)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={queryClient}><MetricsTab client={client} onOpenSettings={onOpenSettings} /></QueryClientProvider>)
  fireEvent.click(await screen.findByRole("button", { name: /Enlazar ficha/ }))
  expect(onOpenSettings).toHaveBeenCalledWith("gbp")
})

it("cambia de periodo y no pide un rango propio a medias", async () => {
  mocks.summary.mockResolvedValue(ok)
  show()
  await screen.findByText("Clics desde Google")
  fireEvent.click(screen.getByRole("button", { name: "Mes pasado" }))
  await vi.waitFor(() => expect(mocks.summary).toHaveBeenCalledWith(7, { preset: "last_month" }))
  fireEvent.click(screen.getByRole("button", { name: "Rango" }))
  expect(await screen.findByText("Elige inicio y fin del rango.")).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-11-01" } })
  fireEvent.change(screen.getByLabelText("Hasta"), { target: { value: "2026-11-15" } })
  await vi.waitFor(() =>
    expect(mocks.summary).toHaveBeenCalledWith(7, { preset: "custom", start: "2026-11-01", end: "2026-11-15" }))
})

it("sin tipo de informe invita a elegirlo y no anuncia la ficha de Google", async () => {
  mocks.summary.mockResolvedValue({ ...ok, profile: null, business_profile: null })
  show({ ...client, report_profile: null } as Client)
  expect(await screen.findByText(/Sin tipo de informe/)).toBeInTheDocument()
  expect(screen.queryByText("Ficha de Google Business")).not.toBeInTheDocument()
})

it("mide la velocidad al pulsar", async () => {
  mocks.summary.mockResolvedValue(ok)
  mocks.pagespeed.mockResolvedValue({
    status: "ok", url: "https://acme.es/", strategy: "mobile", score: 42,
    lab: { lcp_ms: 4100, cls: 0.2 }, field: null, fetched_at: null, cached: false,
  })
  show()
  fireEvent.click(await screen.findByRole("button", { name: "Medir velocidad" }))
  expect(await screen.findByText("42")).toHaveClass("text-red-500")
  expect(mocks.pagespeed).toHaveBeenCalledWith(7, { strategy: "mobile", refresh: false })
  expect(screen.getByText(/no tiene datos de usuarios reales/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: /Volver a medir/ }))
  await vi.waitFor(() => expect(mocks.pagespeed).toHaveBeenLastCalledWith(7, { strategy: "mobile", refresh: true }))
})

it("a quien no es del equipo no le enseña lo que falta por configurar", async () => {
  mocks.summary.mockResolvedValue({ ...ok, key_metrics: [...ok.key_metrics, { ...ok.key_metrics[0], key: "sessions", label: "Visitas a la web", value: null }] })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MetricsTab client={{ ...client, report_profile: null }} external /></QueryClientProvider>)
  expect(await screen.findByText("Clics desde Google")).toBeInTheDocument()
  expect(screen.queryByText("Visitas a la web")).not.toBeInTheDocument()
  expect(document.body).not.toHaveTextContent(/Ajustes|Configuración|Tipo de informe|Sin propiedad/)
})
