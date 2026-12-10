import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { ClientGbpView, GbpCandidate } from "@/lib/types"
import { ClientGbpCard } from "./client-gbp-card"

const mocks = vi.hoisted(() => ({
  canWrite: true,
  isAdmin: false,
  view: vi.fn(),
  candidates: vi.fn(),
  link: vi.fn(),
  unlink: vi.fn(),
}))

vi.mock("@/context/auth-context", () => ({
  useAuth: () => ({ isAdmin: mocks.isAdmin, hasPermission: (_m: string, write = false) => (write ? mocks.canWrite : true) }),
}))
vi.mock("@/lib/api", () => ({
  gbpApi: { clientView: mocks.view, candidates: mocks.candidates, link: mocks.link, unlink: mocks.unlink },
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const HOTEL: GbpCandidate = { location_name: "locations/111", title: "Cigarral Hotel", address: "Calle 1, Toledo",
                              website: "http://www.cigarral.example/", account: "Cuenta", google_email: null, linked: false }
const OTRO: GbpCandidate = { ...HOTEL, location_name: "locations/222", title: "Otro negocio", website: "https://otro.example/" }
const EMPTY: ClientGbpView = { connected_accounts: 1, locations: [], max_locations: 10 }
const LINKED: ClientGbpView = {
  connected_accounts: 1, max_locations: 10,
  locations: [{ location_name: "locations/111", title: "Cigarral Hotel", address: "Calle 1, Toledo",
                website: "http://www.cigarral.example/", linked_at: null, backfilled: false, last_data_date: null,
                error_code: null }],
}
const client = { id: 3, name: "Cigarral", website: "https://cigarral.example", gsc_url: null }

function show() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={qc}><ClientGbpCard client={client} /></QueryClientProvider>)
}

describe("ClientGbpCard", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.canWrite = true
    mocks.isAdmin = false
    mocks.view.mockResolvedValue(EMPTY)
    mocks.candidates.mockResolvedValue({ locations: [OTRO, HOTEL] })
  })

  it("sugiere la ficha con la misma web y la enlaza", async () => {
    mocks.link.mockResolvedValue(LINKED)
    const user = userEvent.setup()
    show()
    const select = await screen.findByLabelText("Ficha")
    expect(await within(select).findByRole("option", { name: /Cigarral Hotel · Calle 1, Toledo \(coincide con su web\)/ }))
      .toBeInTheDocument()
    expect(select).toHaveValue("locations/111")
    await user.click(screen.getByRole("button", { name: "Enlazar" }))
    expect(mocks.link).toHaveBeenCalledWith(3, "locations/111")
    expect(await screen.findByText("Pendiente de la primera importación")).toBeInTheDocument()
  })

  it("desenlaza con confirmación", async () => {
    mocks.view.mockResolvedValue(LINKED)
    mocks.unlink.mockResolvedValue(EMPTY)
    const user = userEvent.setup()
    show()
    await user.click(await screen.findByRole("button", { name: "Desenlazar Cigarral Hotel" }))
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Desenlazar" }))
    expect(mocks.unlink).toHaveBeenCalledWith(3, "locations/111")
  })

  it("sin cuenta conectada lo explica y no pide la lista", async () => {
    mocks.view.mockResolvedValue({ ...EMPTY, connected_accounts: 0 })
    show()
    expect(await screen.findByText(/Pide a un admin que la conecte/)).toBeInTheDocument()
    expect(mocks.candidates).not.toHaveBeenCalled()
  })

  it("quien no edita clientes sólo ve el estado", async () => {
    mocks.canWrite = false
    mocks.view.mockResolvedValue(LINKED)
    show()
    expect(await screen.findByText("Cigarral Hotel")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Desenlazar/ })).not.toBeInTheDocument()
    expect(mocks.candidates).not.toHaveBeenCalled()
  })
})
