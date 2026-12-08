import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { ClientEngineView } from "@/lib/types"
import { EngineSeoCard } from "./engine-seo-card"

const mocks = vi.hoisted(() => ({ canWrite: true, view: vi.fn(), refresh: vi.fn() }))

vi.mock("@/context/auth-context", () => ({ useAuth: () => ({ hasPermission: (_m: string, write = false) => (write ? mocks.canWrite : true) }) }))
vi.mock("@/lib/api", () => ({ engineApi: { view: mocks.view, refresh: mocks.refresh } }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const ID = "7a83db12-0000-4000-8000-000000000001"
const VIEW: ClientEngineView = {
  configured: true, linked: true, engine_client_id: ID, engine_url: `https://engine.magnifytools.com/?client=${ID}`,
  snapshot: {
    fetched_at: "2026-11-28T12:00:00+00:00",
    open_alerts: 2,
    summary: {
      engine_client_id: ID, generated_at: "2026-11-28T11:55:00+00:00",
      period: { days: 30, start: "2026-10-29", end: "2026-11-28" },
      data_freshness: { last_maintenance_at: "2026-11-28T03:00:00+00:00", last_maintenance_status: "partial", last_crawl_at: null },
      inventory: { urls_total: 2766, published: 2405, new_in_period: 233, missing_from_sitemap: 371 },
      content: null,
      curation: { pending_total: 453, by_category: { decay: 125, cannibalizacion: 190 } },
      decay: { open_high: 4, open_total: 20 },
      search: { clicks: 385368, impressions: 19128877, avg_position: 12.4, window_days: 90, source: "gsc" },
      ai_visibility: { last_run_at: null, queries: 25, aio_present: 25, aio_cited: 5, aio_mentioned: 6, organic_top10: null },
      links: { dashboard: `https://engine.magnifytools.com/?client=${ID}`, curation: `https://engine.magnifytools.com/curation?client=${ID}` },
    },
    alerts: [{ id: "decay:1", type: "decay_drop", severity: "high", title: "Caída de tráfico: /blog/a", detail: "−42 % clics",
               url: "https://fitgeneration.es/blog/a", engine_url: "https://engine.magnifytools.com/x", detected_at: "2026-11-27T10:00:00+00:00" }],
  },
}

function show() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={qc}><EngineSeoCard clientId={1} /></QueryClientProvider>)
}

describe("EngineSeoCard", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.canWrite = true
    mocks.view.mockResolvedValue(VIEW)
  })

  it("pinta los bloques, la fecha de los datos, las alertas y los enlaces", async () => {
    show()
    expect(await screen.findByText("SEO · Engine")).toBeInTheDocument()
    expect(screen.getByText("2766")).toBeInTheDocument()  // es-ES no agrupa los miles con 4 cifras
    expect(screen.getByText("453")).toBeInTheDocument()
    expect(screen.getByText("canibalización")).toBeInTheDocument()
    expect(screen.getByText("19.128.877")).toBeInTheDocument()
    // Un bloque a null es "sin datos", no ceros; un dato a null es una raya.
    expect(screen.getByText("Sin datos en Engine.")).toBeInTheDocument()
    expect(screen.getByText(/Datos de Engine del/)).toHaveTextContent("último mantenimiento")
    expect(screen.getByText(/Alertas abiertas/)).toHaveTextContent("2")
    expect(screen.getByRole("link", { name: "Caída de tráfico: /blog/a" })).toHaveAttribute("href", "https://engine.magnifytools.com/x")
    expect(screen.getByRole("link", { name: "Curación" })).toHaveAttribute("href", `https://engine.magnifytools.com/curation?client=${ID}`)
    expect(screen.getByRole("link", { name: "Abrir en Engine" })).toHaveAttribute("href", VIEW.engine_url)
  })

  it("un bloque que Engine no pudo leer dice «no disponible» y avisa de las fuentes de alertas caídas", async () => {
    mocks.view.mockResolvedValue({ ...VIEW, snapshot: { ...VIEW.snapshot!, alert_sources_unavailable: ["crawl_errors"],
      summary: { ...VIEW.snapshot!.summary, decay: null, unavailable: ["decay"] } } })
    show()
    expect(await screen.findByText("Sin datos (no disponible).")).toBeInTheDocument()
    expect(screen.getByText(/Engine no pudo revisar: errores de rastreo/)).toBeInTheDocument()
  })

  it("«Actualizar» trae una foto nueva", async () => {
    mocks.refresh.mockResolvedValue({ ...VIEW, snapshot: { ...VIEW.snapshot!, open_alerts: 0, alerts: [] } })
    const user = userEvent.setup()
    show()
    await user.click(await screen.findByRole("button", { name: "Actualizar" }))
    expect(mocks.refresh).toHaveBeenCalledWith(1)
    expect(await screen.findByText(/Alertas abiertas/)).toHaveTextContent("0")
  })

  it("sin foto todavía lo dice; sin configuración no ofrece actualizar", async () => {
    mocks.view.mockResolvedValue({ ...VIEW, configured: false, snapshot: null })
    show()
    expect(await screen.findByText(/Todavía no hay datos de Engine/)).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("no está configurada")
    expect(screen.queryByRole("button", { name: "Actualizar" })).not.toBeInTheDocument()
  })

  it("sin enlace no pinta nada", async () => {
    mocks.view.mockResolvedValue({ ...VIEW, linked: false, engine_client_id: null, snapshot: null })
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}><EngineSeoCard clientId={1} /></QueryClientProvider>,
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(container).toBeEmptyDOMElement()
  })
})
