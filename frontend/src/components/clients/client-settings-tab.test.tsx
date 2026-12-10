import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ClientSettingsTab } from "./client-settings-tab"

const mocks = vi.hoisted(() => ({
  canWrite: true,
  update: vi.fn(),
  gscStatus: vi.fn(),
}))

vi.mock("@/context/auth-context", () => ({
  useAuth: () => ({ isAdmin: false, hasPermission: (_module: string, write = false) => write ? mocks.canWrite : true }),
}))
vi.mock("@/lib/api", () => ({
  clientsApi: { update: mocks.update },
  gscApi: { getStatus: mocks.gscStatus, listSites: vi.fn() },
  ga4Api: { getStatus: vi.fn().mockResolvedValue({ configured: true, properties: [] }), sync: vi.fn() },
}))
vi.mock("@/lib/query-keys", () => ({ invalidateClientChange: vi.fn() }))
// Tiene sus propios tests (client-bing-card.test.tsx).
vi.mock("@/components/clients/client-bing-card", () => ({ ClientBingCard: () => <div>Bing Webmaster Tools</div> }))
// Tiene sus propios tests (client-engine-link-card.test.tsx).
vi.mock("@/components/clients/client-engine-link-card", () => ({ ClientEngineLinkCard: () => <div>Cliente en Engine</div> }))
// Tiene sus propios tests (client-gbp-card.test.tsx).
vi.mock("@/components/clients/client-gbp-card", () => ({ ClientGbpCard: () => <div>Ficha de Google Business</div> }))

const client = {
  id: 5,
  ga4_property_id: "123456",
  gsc_url: "https://example.com",
} as never

function show() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={queryClient}><ClientSettingsTab client={client} /></QueryClientProvider>)
}

describe("ClientSettingsTab permissions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.canWrite = true
    mocks.update.mockResolvedValue({})
    mocks.gscStatus.mockResolvedValue({ configured: true, connections: [], sites: [] })
  })

  it("shows current analytics settings without a save action to a client reader", () => {
    mocks.canWrite = false
    show()

    expect(screen.getByRole("status")).toHaveTextContent("Puedes consultar estos ajustes")
    expect(screen.getByDisplayValue("123456")).toBeDisabled()
    expect(screen.getByDisplayValue("https://example.com")).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Guardar" })).not.toBeInTheDocument()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it("keeps analytics settings editable for a client writer", async () => {
    const user = userEvent.setup()
    show()

    const ga4 = screen.getByDisplayValue("123456")
    await user.clear(ga4)
    await user.type(ga4, "654321")
    await user.click(screen.getByRole("button", { name: "Guardar" }))

    expect(mocks.update).toHaveBeenCalledWith(5, {
      ga4_property_id: "654321",
      gsc_url: "https://example.com",
    })
  })

  it("shows how far the saved Search Console property has been imported", async () => {
    mocks.gscStatus.mockResolvedValue({
      configured: true,
      connections: [{ id: 1, status: "connected", google_email: "seo@magnify.ing", connected_by: "David", connected_at: "2026-10-01T10:00:00Z" }],
      sites: [{ site_url: "https://example.com/", clients: [{ id: 5, name: "Ejemplo" }], backfilled: true,
                last_data_date: "2026-10-15", last_synced_at: "2026-10-18T06:00:00Z", error_code: "no_access" }],
    })
    show()

    expect(await screen.findByText(/Datos importados hasta el 15 de octubre de 2026/)).toBeInTheDocument()
    expect(screen.getByText("La cuenta conectada no tiene acceso a esta propiedad.")).toBeInTheDocument()
  })

  it("edits the GA4 events that count as a lead only when they change", async () => {
    const user = userEvent.setup()
    show()
    const events = screen.getByLabelText("Eventos que cuentan como lead")
    expect(events).toHaveValue("generate_lead")
    await user.clear(events)
    await user.type(events, "generate_lead_*, form_enviado")
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    expect(mocks.update).toHaveBeenCalledWith(5, expect.objectContaining({
      ga4_lead_events: ["generate_lead_*", "form_enviado"],
    }))
  })

  it("no longer links the client to Vigil", () => {
    show()
    expect(screen.queryByLabelText("Cliente en Vigil")).not.toBeInTheDocument()
  })
})
