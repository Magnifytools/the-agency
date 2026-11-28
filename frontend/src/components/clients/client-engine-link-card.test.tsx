import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { ClientEngineView, EngineClientOption } from "@/lib/types"
import { ClientEngineLinkCard } from "./client-engine-link-card"

const mocks = vi.hoisted(() => ({
  canWrite: true,
  view: vi.fn(),
  listClients: vi.fn(),
  link: vi.fn(),
  create: vi.fn(),
  unlink: vi.fn(),
}))

vi.mock("@/context/auth-context", () => ({ useAuth: () => ({ hasPermission: (_m: string, write = false) => (write ? mocks.canWrite : true) }) }))
vi.mock("@/lib/api", () => ({
  engineApi: { view: mocks.view, listClients: mocks.listClients, link: mocks.link, create: mocks.create, unlink: mocks.unlink },
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const FIT = "7a83db12-0000-4000-8000-000000000001"
const OPTIONS: EngineClientOption[] = [
  { engine_client_id: "11111111-0000-4000-8000-000000000000", slug: "sage", name: "Sage", domains: ["sage.com"], agency_client_id: 9, engine_url: null },
  { engine_client_id: FIT, slug: "fit-generation", name: "Fit Generation", domains: ["fitgeneration.es"], agency_client_id: null,
    engine_url: `https://engine.magnifytools.com/?client=${FIT}` },
]
const UNLINKED: ClientEngineView = { configured: true, linked: false, engine_client_id: null, engine_url: null, snapshot: null }
const LINKED: ClientEngineView = { configured: true, linked: true, engine_client_id: FIT,
                                   engine_url: `https://engine.magnifytools.com/?client=${FIT}`, snapshot: null }
const client = { id: 1, name: "Fit Generation", gsc_url: "sc-domain:fitgeneration.es", website: null } as never

function show() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={qc}><ClientEngineLinkCard client={client} /></QueryClientProvider>)
}

describe("ClientEngineLinkCard", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.canWrite = true
    mocks.view.mockResolvedValue(UNLINKED)
    mocks.listClients.mockResolvedValue(OPTIONS)
  })

  it("sugiere el cliente de Engine con el mismo dominio y lo enlaza", async () => {
    mocks.link.mockResolvedValue(LINKED)
    const user = userEvent.setup()
    show()
    const select = await screen.findByLabelText("Cliente en Engine")
    expect(await within(select).findByRole("option", { name: /Fit Generation · fitgeneration.es \(coincide con su web\)/ })).toBeInTheDocument()
    expect(select).toHaveValue(FIT)
    // El que ya está enlazado a otro cliente de The Agency no se puede elegir.
    expect(within(select).getByRole("option", { name: /Sage.*enlazado a otro cliente/ })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Enlazar" }))
    expect(mocks.link).toHaveBeenCalledWith(1, FIT)
    expect(await screen.findByText(/Enlazado con/)).toBeInTheDocument()
  })

  it("crea el cliente en Engine con su dominio tras confirmar", async () => {
    mocks.create.mockResolvedValue(LINKED)
    const user = userEvent.setup()
    show()
    await user.click(await screen.findByRole("button", { name: "Crear en Engine" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("con el dominio fitgeneration.es")
    await user.click(within(dialog).getByRole("button", { name: "Crear en Engine" }))
    expect(mocks.create).toHaveBeenCalledWith(1, "fitgeneration.es")
  })

  it("desenlaza tras confirmar", async () => {
    mocks.view.mockResolvedValue(LINKED)
    mocks.unlink.mockResolvedValue(UNLINKED)
    const user = userEvent.setup()
    show()
    await user.click(await screen.findByRole("button", { name: "Desenlazar" }))
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Desenlazar" }))
    expect(mocks.unlink).toHaveBeenCalledWith(1)
    expect(await screen.findByText(/Sin enlazar/)).toBeInTheDocument()
  })

  it("sin configuración en el servidor lo explica y no pide la lista a Engine", async () => {
    mocks.view.mockResolvedValue({ ...UNLINKED, configured: false })
    show()
    expect(await screen.findByRole("status")).toHaveTextContent("no está configurada")
    expect(mocks.listClients).not.toHaveBeenCalled()
  })

  it("quien sólo lee clientes ve el estado sin acciones", async () => {
    mocks.canWrite = false
    mocks.view.mockResolvedValue(LINKED)
    show()
    expect(await screen.findByText(/Enlazado con/)).toBeInTheDocument()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
    expect(mocks.listClients).not.toHaveBeenCalled()
  })
})
