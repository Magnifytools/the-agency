import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { beforeEach, expect, it, vi } from "vitest"
import { ReportBoard } from "./report-board"
import type { GenerationPreviewItem } from "@/lib/report-policy-api"

const mocks = vi.hoisted(() => ({ preview: vi.fn(), generate: vi.fn(), skip: vi.fn(), unskip: vi.fn(), auth: { id: 2, admin: true, write: true } }))
vi.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: { id: mocks.auth.id }, isAdmin: mocks.auth.admin, hasPermission: (_module: string, write?: boolean) => !write || mocks.auth.write }) }))
vi.mock("@/lib/api", () => ({ api: {} }))
vi.mock("@/lib/report-policy-api", async () => { const actual = await vi.importActual<typeof import("@/lib/report-policy-api")>("@/lib/report-policy-api"); return { ...actual, reportPolicyApi: { generationPreview: mocks.preview, generateCohort: mocks.generate, skipPeriod: mocks.skip, unskipPeriod: mocks.unskip } } })

const none = { digest: { latest_digest_id: null, latest_status: null, version_count: 0 } }
function item(id: number, name: string, overrides: Partial<GenerationPreviewItem> = {}): GenerationPreviewItem {
  return { client_id: id, client_name: name, policy_revision: 4, cadence: "monthly", responsible_user_id: 2, responsible_name: "Nacho", period_start: "2026-09-01", period_end: "2026-09-30", eligible: true, reason: "eligible", latest_digest_id: null, version_count: 0, state: "missing", ...none, internal_distribution: { digest_id: null, state: null, delivery_id: null, sent_at: null }, external_delivery: { digest_id: null, state: "unconfirmed", actor_name: null, confirmed_at: null }, ...overrides }
}
const prepared = { eligible: false, reason: "already_exists" as const, state: "draft", digest: { latest_digest_id: 40, latest_status: "sent" as const, version_count: 1 } }
const items = [
  item(1, "Sage", { ...prepared, state: "externally_delivered", digest: { latest_digest_id: 41, latest_status: "draft", version_count: 1 }, external_delivery: { digest_id: 41, state: "confirmed", actor_name: "David", confirmed_at: "2026-10-02T09:00:00Z" } }),
  item(2, "Fit Generation", prepared),
  item(3, "Acme", {}),
  item(4, "Sin config", { eligible: false, reason: "policy_missing", policy_revision: null, cadence: null, state: "not_configured" }),
  item(5, "Semanal", { cadence: "weekly", period_start: "2026-10-05", period_end: "2026-10-11" }),
  item(8, "Desactivada", { eligible: false, reason: "policy_disabled", policy_revision: 4, cadence: null, period_start: null, period_end: null, state: "disabled" }),
  // Con las dos cadencias, la fila semanal no entra en el ciclo mensual.
  item(3, "Acme", { cadence: "weekly", period_start: "2026-10-12", period_end: "2026-10-18" }),
  item(6, "Interno", { eligible: false, reason: "internal_client" }),
  item(7, "Inactivo", { eligible: false, reason: "client_inactive" }),
]

function setup(props: Parameters<typeof ReportBoard>[0] = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/digests"]}><Routes>
    <Route path="/digests" element={<ReportBoard {...props} />} />
    <Route path="/digests/:id/edit" element={<p>Editor abierto</p>} />
  </Routes></MemoryRouter></QueryClientProvider>)
}
const row = async (name: string) => (await screen.findByText(name)).closest("li") as HTMLElement
const list = () => within(screen.getByRole("list", { name: "Reportes por cliente" })).getAllByRole("listitem")

beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear(); mocks.auth = { id: 2, admin: true, write: true }
  mocks.preview.mockResolvedValue({ as_of: "2026-10-19", scope: "team", items, counts: { eligible: 1, excluded: 6 } })
})

it("una fila por cliente con su reporte semanal y su mensual, primero lo que falta", async () => {
  setup()
  await screen.findByRole("list", { name: "Reportes por cliente" })
  expect(mocks.preview).toHaveBeenCalledWith("team")
  const names = list().map(li => li.querySelector("a")?.textContent)
  // Internos e inactivos, fuera; sin ningún reporte activado, sólo se nombran.
  expect(names).toEqual(["Acme", "Semanal", "Fit Generation", "Sage"])
  expect(screen.getByText(/Sin reportes activados/)).toHaveTextContent("Sin reportes activados: Desactivada, Sin config.")
  expect(screen.getByRole("link", { name: "Sin config" })).toHaveAttribute("href", "/clients/4?tab=resumenes")
  const acme = await row("Acme")
  const weekly = within(acme).getByRole("region", { name: "Reporte semanal de Acme" })
  const monthly = within(acme).getByRole("region", { name: "Reporte mensual de Acme" })
  expect(within(weekly).getByText("12 oct – 18 oct")).toBeInTheDocument()
  expect(within(weekly).getByRole("button", { name: "Generar reporte semanal de Acme" })).toBeInTheDocument()
  expect(within(monthly).getByText("septiembre de 2026")).toBeInTheDocument()
  expect(within(monthly).getByText("Pendiente de generar")).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "Acme" })).toHaveAttribute("href", "/digests?client_id=3")

  const count = screen.getByRole("list", { name: "Recuento de reportes" })
  expect(count).toHaveTextContent("Reporte semanal · 12 oct – 18 oct: 0 de 2 entregados · 2 sin preparar · 0 sin entregar")
  expect(count).toHaveTextContent("Reporte mensual · septiembre de 2026: 1 de 3 entregados · 1 sin preparar · 1 sin entregar")

  const fit = await row("Fit Generation")
  // Legacy "sent" status is not proof of delivery.
  expect(within(fit).getByText("Borrador sin entregar")).toBeInTheDocument()
  expect(within(fit).getByText(/sistema antiguo/)).toBeInTheDocument()
  expect(within(fit).getByRole("link", { name: "Abrir reporte mensual de Fit Generation" })).toHaveAttribute("href", "/digests/40/edit")
  expect(within(fit).getByRole("link", { name: "Activar el reporte semanal de Fit Generation" })).toHaveAttribute("href", "/clients/2?tab=resumenes")
  const sage = await row("Sage")
  expect(within(sage).getByText("Entregado")).toBeInTheDocument()
  expect(within(sage).getByText(/Entregado por David el 2 oct/)).toBeInTheDocument()
  for (const name of ["Interno", "Inactivo"]) expect(screen.queryByText(name)).not.toBeInTheDocument()
})

it("un solo tipo o un solo cliente", async () => {
  setup({ clientId: 3, cadence: "monthly" })
  expect(await screen.findByRole("heading", { name: "Acme" })).toBeInTheDocument()
  expect(list()).toHaveLength(1)
  expect(screen.getByRole("region", { name: "Reporte mensual de Acme" })).toBeInTheDocument()
  expect(screen.queryByRole("region", { name: "Reporte semanal de Acme" })).not.toBeInTheDocument()
  expect(screen.queryByRole("list", { name: "Recuento de reportes" })).not.toBeInTheDocument()
})

it("explica por qué un cliente no tiene reportes que preparar", async () => {
  setup({ clientId: 6 })
  expect(await screen.findByText(/es interno o ya no está activo/)).toBeInTheDocument()
})

it("generates the missing month and opens the new version", async () => {
  mocks.generate.mockResolvedValue({ results: [{ client_id: 3, outcome: "generated", digest_id: 77 }] })
  setup()
  fireEvent.click(await screen.findByRole("button", { name: "Generar reporte mensual de Acme" }))
  expect(await screen.findByText("Editor abierto")).toBeInTheDocument()
  expect(mocks.generate).toHaveBeenCalledWith({ tone: "cercano", items: [{ generation_key: expect.stringMatching(/^[A-Za-z0-9_-]{16,64}$/), client_id: 3, policy_revision: 4, period_start: "2026-09-01", period_end: "2026-09-30" }] })
  expect(Object.keys(localStorage)).toEqual([])
})

it("explains a skipped generation and keeps an unconfirmed one recoverable", async () => {
  mocks.generate.mockResolvedValueOnce({ results: [{ client_id: 3, outcome: "skipped", reason: "concurrent_generation" }] })
  setup()
  fireEvent.click(await screen.findByRole("button", { name: "Generar reporte mensual de Acme" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("Otra persona lo está preparando ahora.")

  mocks.generate.mockRejectedValueOnce(new Error("Network Error"))
  fireEvent.click(screen.getByRole("button", { name: "Generar reporte mensual de Acme" }))
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Recarga la página"))
  expect(Object.keys(localStorage)).toHaveLength(1)
})

it("members see only their clients and cannot generate without write access", async () => {
  mocks.auth = { id: 2, admin: false, write: false }
  setup()
  expect(await screen.findByText(/a tu cargo/)).toBeInTheDocument()
  expect(mocks.preview).toHaveBeenCalledWith("mine")
  expect(screen.queryByRole("button", { name: /Generar/ })).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: /^Saltar/ })).not.toBeInTheDocument()
})

it("salta un periodo pendiente con su motivo (sugerencia de Nacho: vacaciones)", async () => {
  mocks.skip.mockResolvedValue({ id: 70, reason: "Vacaciones", skipped_by_name: "Nacho", skipped_at: "2026-10-03T08:00:00Z" })
  setup()
  // Lo entregado no se salta.
  expect(within(await row("Sage")).queryByRole("button", { name: /^Saltar/ })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Saltar septiembre de 2026 de Acme" }))
  const dialog = screen.getByRole("dialog")
  expect(within(dialog).getByRole("button", { name: "Saltar periodo" })).toBeDisabled()
  fireEvent.click(within(dialog).getByRole("button", { name: "Vacaciones" }))
  fireEvent.click(within(dialog).getByRole("button", { name: "Saltar periodo" }))
  await waitFor(() => expect(mocks.skip).toHaveBeenCalledWith({
    client_id: 3, period_start: "2026-09-01", period_end: "2026-09-30", reason: "Vacaciones",
  }))
  await waitFor(() => expect(mocks.preview.mock.calls.length).toBeGreaterThan(1))
})

it("un periodo saltado dice quién y por qué, no cuenta como pendiente y vuelve a pendiente", async () => {
  mocks.unskip.mockResolvedValue(undefined)
  mocks.preview.mockResolvedValue({ as_of: "2026-10-19", scope: "team", counts: { eligible: 0, excluded: 1 }, items: [
    item(3, "Acme", { eligible: false, reason: "skipped", state: "skipped",
      skip: { id: 70, reason: "Vacaciones", skipped_by_name: "Nacho", skipped_at: "2026-10-03T08:00:00Z" } }),
  ] })
  setup()
  const acme = await row("Acme")
  expect(within(acme).getByText("Saltado")).toBeInTheDocument()
  expect(within(acme).getByText(/Saltado por Nacho el 3 oct: Vacaciones/)).toBeInTheDocument()
  expect(screen.getByRole("list", { name: "Recuento de reportes" })).toHaveTextContent("0 sin preparar · 0 sin entregar · 1 saltados")
  expect(within(acme).queryByRole("button", { name: /Generar/ })).not.toBeInTheDocument()
  fireEvent.click(within(acme).getByRole("button", { name: "Volver a pendiente septiembre de 2026 de Acme" }))
  await waitFor(() => expect(mocks.unskip).toHaveBeenCalledWith(70))
})
