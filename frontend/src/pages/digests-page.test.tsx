import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { Link, MemoryRouter } from "react-router-dom"
import { beforeEach, expect, it, vi } from "vitest"
import { businessDateString } from "@/lib/dates"
import { lastClosedPeriod } from "@/lib/report-cadence"
import DigestsPage from "./digests-page"
const mocks = vi.hoisted(() => ({ api: {list: vi.fn(), render: vi.fn(), generate: vi.fn(), recoverGeneration: vi.fn(), updateStatus: vi.fn(), delete: vi.fn()}, clients: vi.fn(), policy: vi.fn(), deliver: vi.fn(), send: vi.fn(), auth: { id: 1, write: true, admin: true } }))
vi.mock("@/lib/api", () => ({digestsApi: mocks.api, clientsApi: {listAll: mocks.clients}, discordApi: {sendDigest: mocks.send}}))
vi.mock("@/lib/report-policy-api", () => ({reportPolicyApi: {getPolicy: mocks.policy, recordExternalEvent: mocks.deliver}, reportPolicyKeys: {all: ["report-policy"], preview: ["digest-generation-preview"], external: ["digest-external-delivery"]}}))
vi.mock("@/context/auth-context", () => ({useAuth: () => ({user: {id: mocks.auth.id}, isAdmin: mocks.auth.admin, hasPermission: (_module: string, write?: boolean) => !write || mocks.auth.write})}))
vi.mock("@/components/digests/digest-cohort", () => ({DigestCohort: ({clientId, expectedPeriod}: {clientId?: number; expectedPeriod?: {start: string; end: string}}) => expectedPeriod ? <div>Período esperado {expectedPeriod.start} — {expectedPeriod.end} <Link to={`/digests?client_id=${clientId}`}>Ver períodos actuales</Link></div> : <div>Selección de clientes</div>}))
vi.mock("@/components/delivery-receipts", () => ({DeliveryReceipts: ({sourceId}: {sourceId: number}) => <p>Recibos #{sourceId}</p>, deliveryToast: vi.fn()}))
const source = {id: 10, client_id: 1, client_name: "Acme", status: "draft", can_delete: true, tone: "cercano", period_start: "2026-09-07", period_end: "2026-09-13", generated_at: null, created_by: 1}
function setup(route = "/digests") {
  const client = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}})
  const node = () => <QueryClientProvider client={client}><MemoryRouter initialEntries={[route]}><DigestsPage /></MemoryRouter></QueryClientProvider>
  return {...render(node()), node}
}
// Las acciones secundarias de cada fila viven en su menú "Más acciones".
function rowAction(index: number, item: string) {
  fireEvent.click(screen.getAllByTitle("Más acciones")[index])
  fireEvent.click(screen.getByRole("menuitem", {name: item}))
}
function menuItems(row: HTMLElement) {
  fireEvent.click(within(row).getByTitle("Más acciones"))
  const items = screen.getAllByRole("menuitem").map(item => item.textContent)
  fireEvent.keyDown(document, {key: "Escape"})
  return items
}
beforeEach(() => {vi.resetAllMocks(); localStorage.clear(); mocks.auth = {id: 1, write: true, admin: true}; mocks.api.list.mockResolvedValue([source, {...source, id: 20, client_id: 2, client_name: "Other"}]); mocks.clients.mockResolvedValue([{id: 1, name: "Acme", status: "active", is_internal: false}]); mocks.policy.mockResolvedValue({configured: true, enabled: false, responsible_user_id: 1, responsible_can_prepare: true}); mocks.api.render.mockResolvedValue({rendered: "Rendered"}); mocks.api.generate.mockResolvedValue({...source, id: 30}); mocks.send.mockResolvedValue({status: "pending"})})
it("explains missing member policy and allows generation after configuration is rechecked", async () => {
  mocks.auth.admin = false
  mocks.policy.mockRejectedValueOnce({response: {status: 403}}).mockResolvedValue({configured: true, enabled: false, responsible_user_id: 1, responsible_can_prepare: true})
  setup()
  fireEvent.click(await screen.findByRole("button", {name: "Preparar uno"}))
  fireEvent.change(screen.getByLabelText("Cliente"), {target: {value: "1"}})
  expect(await screen.findByText(/Pide a un administrador que lo revise/)).toBeInTheDocument()
  expect(screen.getByRole("button", {name: "Generar borrador"})).toBeDisabled()
  expect(mocks.api.generate).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", {name: "Comprobar configuración de nuevo"}))
  await waitFor(() => expect(screen.getByRole("button", {name: "Generar borrador"})).toBeEnabled())
  fireEvent.click(screen.getByRole("button", {name: "Generar borrador"}))
  await waitFor(() => expect(mocks.api.generate).toHaveBeenCalledWith(expect.objectContaining({client_id: 1})))
}, 15000)
it("blocks an assigned member whose digest permission is unavailable", async () => {
  mocks.auth.admin = false
  mocks.policy.mockResolvedValue({configured: true, enabled: true, responsible_user_id: 1, responsible_can_prepare: false})
  setup()
  fireEvent.click(await screen.findByRole("button", {name: "Preparar uno"}))
  fireEvent.change(screen.getByLabelText("Cliente"), {target: {value: "1"}})
  expect(await screen.findByText(/Ya no puedes preparar reportes/)).toBeInTheDocument()
  expect(screen.getByRole("button", {name: "Generar borrador"})).toBeDisabled()
  expect(mocks.api.generate).not.toHaveBeenCalled()
}, 15000)
it("offers deletion only when the server confirms the version can be deleted", async () => {
  mocks.api.list.mockResolvedValueOnce([{...source, status: "reviewed", can_delete: false}, {...source, id: 20, client_name: "Other", status: "sent", can_delete: true}, {...source, id: 30, client_name: "Free"}])
  setup()
  const acme = (await screen.findByRole("cell", {name: "Acme"})).closest("tr")!
  const other = screen.getByRole("cell", {name: "Other"}).closest("tr")!
  const free = screen.getByRole("cell", {name: "Free"}).closest("tr")!
  expect(menuItems(acme)).not.toContain("Eliminar")
  expect(menuItems(other)).not.toContain("Eliminar")
  expect(menuItems(free)).toContain("Eliminar")
})
it("names each summary action and explains that generation creates a draft", async () => {
  setup()
  const acme = (await screen.findByRole("cell", {name: "Acme"})).closest("tr")!
  expect(within(acme).getByRole("button", {name: "Editar reporte de Acme, versión #10"})).toBeInTheDocument()
  expect(within(acme).getByRole("button", {name: "Más acciones del reporte de Acme, versión #10"})).toBeInTheDocument()
  expect(menuItems(acme)).toEqual(["Vista previa", "Descargar PDF", "Copiar para Slack", "Copiar para email (texto)", "Discord interno…", "Eliminar"])
  fireEvent.click(screen.getByRole("button", {name: "Preparar uno"}))
  expect(screen.getByText(/generar no envía ningún mensaje/i)).toBeInTheDocument()
})
it("does not offer deletion to a reader even if a stale list says the version is deletable", async () => {
  mocks.auth.write = false
  setup()
  const row = (await screen.findByRole("cell", {name: "Acme"})).closest("tr")!
  expect(menuItems(row)).not.toContain("Eliminar")
})
it("clears an exact incident period when returning to current periods on the same route", async () => {
  setup("/digests?client_id=1&period_start=2026-08-01&period_end=2026-08-31")
  await screen.findByText("Período esperado 2026-08-01 — 2026-08-31")
  fireEvent.click(screen.getByRole("link", {name: "Ver períodos actuales"}))
  await waitFor(() => expect(screen.queryByText(/Período esperado/)).not.toBeInTheDocument())
  expect(mocks.api.list).toHaveBeenLastCalledWith(expect.objectContaining({client_id: 1, period_from: undefined, period_to: undefined}))
})
it("keeps individual generation and removes the unreviewed generate-all action", async () => {
  setup()
  await screen.findByRole("cell", {name: "Acme"})
  expect(screen.queryByRole("button", {name: "Generar todos"})).not.toBeInTheDocument()
  expect(screen.queryByTitle("Marcar como enviado (histórico)")).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", {name: "Preparar uno"}))
  fireEvent.change(screen.getByLabelText("Cliente"), {target: {value: "1"}})
  // El mes anterior o la última semana cerrada, con sus fechas a la vista.
  fireEvent.change(screen.getByLabelText("Reporte"), {target: {value: "monthly"}})
  const {start, end} = lastClosedPeriod("monthly", businessDateString())
  fireEvent.click(screen.getByRole("button", {name: "Generar borrador"}))
  await waitFor(() => expect(mocks.api.generate).toHaveBeenCalledWith({generation_key: expect.stringMatching(/^[A-Za-z0-9_-]{16,64}$/), client_id: 1, tone: "cercano", period_start: start, period_end: end}))
})
it("recovers an uncertain individual request after reload and retries the same key", async () => {
  const generationKey = "individual-recovery-key"
  localStorage.setItem(`agency:digest-generation:1:${generationKey}`, JSON.stringify({ kind: "individual", operation_key: generationKey, generation_key: generationKey, client_id: 1, tone: "formal" }))
  mocks.api.recoverGeneration.mockRejectedValueOnce({ response: { status: 404 } })
  setup()
  expect(await screen.findByText(/Todavía no hay una versión confirmada/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Reintentar la misma solicitud" }))
  await waitFor(() => expect(mocks.api.generate).toHaveBeenCalledWith({ generation_key: generationKey, client_id: 1, tone: "formal", period_start: undefined, period_end: undefined }))
  expect(localStorage.getItem(`agency:digest-generation:1:${generationKey}`)).toBeNull()
})
it("discards a stuck individual request once the server confirms nothing was created", async () => {
  const generationKey = "individual-stuck-key"
  localStorage.setItem(`agency:digest-generation:1:${generationKey}`, JSON.stringify({ kind: "individual", operation_key: generationKey, generation_key: generationKey, client_id: 1, tone: "formal" }))
  mocks.api.recoverGeneration.mockRejectedValueOnce({ response: { status: 404 } })
  setup()
  fireEvent.click(await screen.findByRole("button", { name: "Descartar la solicitud" }))
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Descartar" }))
  await waitFor(() => expect(screen.queryByText(/sin respuesta confirmada/)).not.toBeInTheDocument())
  expect(localStorage.getItem(`agency:digest-generation:1:${generationKey}`)).toBeNull()
  expect(mocks.api.generate).not.toHaveBeenCalled()
})
it("a definitive 502 from the server does not leave the request stuck", async () => {
  const generationKey = "individual-invalid-key"
  localStorage.setItem(`agency:digest-generation:1:${generationKey}`, JSON.stringify({ kind: "individual", operation_key: generationKey, generation_key: generationKey, client_id: 1, tone: "formal" }))
  mocks.api.recoverGeneration.mockRejectedValueOnce({ response: { status: 404 } })
  mocks.api.generate.mockRejectedValueOnce({ response: { status: 502, data: { detail: { code: "invalid_provider_response", message: "El proveedor devolvió un reporte no válido." } } } })
  setup()
  expect(await screen.findByText(/Todavía no hay una versión confirmada/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Reintentar la misma solicitud" }))
  await waitFor(() => expect(localStorage.getItem(`agency:digest-generation:1:${generationKey}`)).toBeNull())
  expect(screen.queryByText(/sin respuesta confirmada/)).not.toBeInTheDocument()
})
it("cannot retry a persisted individual request after write permission is revoked", async () => {
  const generationKey = "individual-revoked-key"
  localStorage.setItem(`agency:digest-generation:1:${generationKey}`, JSON.stringify({ kind: "individual", operation_key: generationKey, generation_key: generationKey, client_id: 1, tone: "formal" }))
  mocks.auth.write = false
  mocks.api.recoverGeneration.mockRejectedValueOnce({ response: { status: 404 } })
  setup()
  expect(await screen.findByText(/Todavía no hay una versión confirmada/)).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Reintentar la misma solicitud" })).not.toBeInTheDocument()
  expect(mocks.api.generate).not.toHaveBeenCalled()
})
it("late preview A cannot appear under B and only the current format wins", async () => {
  let old!: (value: unknown) => void
  mocks.api.render.mockImplementationOnce(() => new Promise(done => {old = done})).mockResolvedValueOnce({rendered: "B current"})
  setup()
  await screen.findByRole("cell", {name: "Acme"})
  rowAction(0, "Vista previa")
  fireEvent.keyDown(document, {key: "Escape"})
  rowAction(1, "Vista previa")
  await screen.findByText("B current")
  await act(async () => {old({rendered: "A stale"})})
  expect(screen.getByRole("dialog")).toHaveTextContent("Other · Versión #20")
  expect(screen.queryByText("A stale")).not.toBeInTheDocument()
})
it("same version reopen has a new epoch, so old success cannot replace the new render", async () => {
  let old!: (value: unknown) => void
  mocks.api.render.mockImplementationOnce(() => new Promise(done => {old = done})).mockResolvedValueOnce({rendered: "New render"})
  setup(); await screen.findByRole("cell", {name: "Acme"})
  rowAction(0, "Vista previa"); fireEvent.keyDown(document, {key: "Escape"}); rowAction(0, "Vista previa")
  await screen.findByText("New render")
  await act(async () => {old({rendered: "Old render"})})
  expect(screen.queryByText("Old render")).not.toBeInTheDocument()
})
it("Discord cannot share stale A content while B is loading or has failed", async () => {
  let old!: (value: unknown) => void
  let fail!: (value: unknown) => void
  mocks.api.render.mockImplementationOnce(() => new Promise(done => {old = done})).mockImplementationOnce(() => new Promise((_done, reject) => {fail = reject})).mockResolvedValueOnce({rendered: "B confirmed render"})
  setup(); await screen.findByRole("cell", {name: "Acme"})
  rowAction(0, "Discord interno…"); await waitFor(() => expect(mocks.api.render).toHaveBeenCalledTimes(1)); fireEvent.keyDown(document, {key: "Escape"}); rowAction(1, "Discord interno…"); await waitFor(() => expect(mocks.api.render).toHaveBeenCalledTimes(2))
  await act(async () => {old({rendered: "A stale"})})
  const share = screen.getByRole("button", {name: "Compartir en Discord interno"})
  expect(share).toBeDisabled(); expect(screen.queryByText("A stale")).not.toBeInTheDocument()
  await act(async () => {fail(new Error("Render failed"))})
  expect(share).toBeDisabled()
  fireEvent.click(screen.getByRole("button", {name: "Reintentar vista previa de Discord"}))
  await screen.findByText("B confirmed render")
  fireEvent.click(share)
  await waitFor(() => expect(mocks.send).toHaveBeenCalledWith(20, "B confirmed render"))
})
it("an old session cannot put its render in the new user's dialog", async () => {
  let old!: (value: unknown) => void
  mocks.api.render.mockImplementationOnce(() => new Promise(done => {old = done})).mockResolvedValueOnce({rendered: "New identity"})
  const view = setup(); await screen.findByRole("cell", {name: "Acme"})
  rowAction(0, "Vista previa")
  await waitFor(() => expect(mocks.api.render).toHaveBeenCalledTimes(1))
  mocks.auth.id = 2; view.rerender(view.node())
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  await screen.findAllByTitle("Más acciones"); rowAction(1, "Vista previa")
  await screen.findByText("New identity")
  await act(async () => {old({rendered: "Old identity"})})
  expect(screen.queryByText("Old identity")).not.toBeInTheDocument()
})
it("read-only history allows consultation and copying without dead write controls", async () => {
  mocks.auth.write = false
  setup(); await screen.findByRole("cell", {name: "Acme"})
  expect(screen.queryByRole("button", {name: "Preparar uno"})).not.toBeInTheDocument()
  expect(screen.getAllByTitle("Consultar versión")[0]).not.toBeDisabled()
  expect(screen.queryByTitle("Discord (interno)")).not.toBeInTheDocument()
  expect(screen.queryByLabelText("Estado histórico de versión #10")).not.toBeInTheDocument()
  expect(screen.queryByRole("button", {name: /Marcar como entregado/})).not.toBeInTheDocument()
  expect(within(screen.getAllByRole("cell", {name: "Acme"})[0].closest("tr")!).getByText("Borrador")).toBeInTheDocument()
  expect(screen.getByText("Abre una versión para consultar su texto y sus fuentes.")).toBeInTheDocument()
  rowAction(0, "Vista previa")
  await screen.findByText("Rendered")
  expect(within(screen.getByRole("dialog")).getByRole("button", {name: "Copiar"})).not.toBeDisabled()
})
it("format switching ignores late failures from the previous rendering", async () => {
  let fail!: (value: unknown) => void
  mocks.api.render.mockImplementationOnce(() => new Promise((_done, reject) => {fail = reject})).mockResolvedValueOnce({rendered: "Email current"})
  setup(); await screen.findByRole("cell", {name: "Acme"})
  rowAction(0, "Vista previa")
  await waitFor(() => expect(mocks.api.render).toHaveBeenCalledTimes(1))
  fireEvent.click(screen.getByRole("button", {name: "Email"}))
  await screen.findByText("Email current")
  await act(async () => {fail(new Error("Old request failed"))})
  expect(screen.getByText("Email current")).toBeInTheDocument()
  expect(screen.queryByRole("button", {name: "Reintentar vista previa"})).not.toBeInTheDocument()
  expect(screen.getByRole("button", {name: "Copiar"})).not.toBeDisabled()
})
it("loads beyond 20 versions without duplicate rows and resets pagination when filters change", async () => {
  const first = Array.from({length: 20}, (_,index) => ({...source, id: index+1, client_name: `Version ${index+1}`}))
  mocks.api.list.mockImplementation(async params => params.status === "reviewed" ? [{...source, id: 99, client_name: "Filtered version", status: "reviewed"}] : params.offset === 0 ? first : [{...source, id: 20, client_name: "Version 20"}, {...source, id: 21, client_name: "Version 21"}])
  setup()
  fireEvent.click(await screen.findByText("Cargar versiones anteriores", {exact: true}))
  expect((await screen.findByText("Version 21", {exact: true})).closest("td")).not.toBeNull()
  expect(screen.getAllByText("Version 20", {exact: true})).toHaveLength(1)
  expect(screen.getByText("Mostrando 21 versiones.")).toBeInTheDocument()
  expect(mocks.api.list).toHaveBeenCalledWith(expect.objectContaining({limit: 20, offset: 20}))
  fireEvent.change(screen.getByLabelText("Filtrar por estado"), {target: {value: "reviewed"}})
  expect((await screen.findByText("Filtered version", {exact: true})).closest("td")).not.toBeNull()
  expect(mocks.api.list).toHaveBeenLastCalledWith(expect.objectContaining({status: "reviewed", offset: 0}))
  expect(screen.queryByText("Version 21", {exact: true})).not.toBeInTheDocument()
  expect(screen.getByText("Mostrando 1 versión.")).toBeInTheDocument()
})
it("a failed next page keeps loaded history and offers retry", async () => {
  const first = Array.from({length: 20}, (_,index) => ({...source, id: index+1, client_name: `Version ${index+1}`}))
  mocks.api.list.mockResolvedValueOnce(first).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([{...source, id: 21, client_name: "Older version"}])
  setup()
  fireEvent.click(await screen.findByText("Cargar versiones anteriores", {exact: true}))
  const retry = await screen.findByText("Reintentar versiones anteriores", {exact: true})
  expect(screen.getByText("Version 1", {exact: true})).toBeInTheDocument()
  fireEvent.click(retry)
  await screen.findByText("Older version", {exact: true})
})

it("keeps inactive clients in history without offering them for new reports", async () => {
  mocks.clients.mockResolvedValue([
    {id: 1, name: "Acme", status: "active", is_internal: false},
    {id: 2, name: "Finished client", status: "finished", is_internal: false},
    {id: 3, name: "Internal client", status: "active", is_internal: true},
  ])
  setup()
  await screen.findByRole("option", {name: "Finished client"})
  expect(mocks.clients).toHaveBeenCalledWith()
  expect(within(screen.getByLabelText("Filtrar por cliente")).getByRole("option", {name: "Finished client"})).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", {name: "Preparar uno"}))
  const choices = within(screen.getByLabelText("Cliente"))
  expect(choices.getByRole("option", {name: "Acme"})).toBeInTheDocument()
  expect(choices.queryByRole("option", {name: "Finished client"})).not.toBeInTheDocument()
  expect(choices.queryByRole("option", {name: "Internal client"})).not.toBeInTheDocument()
})
it("el historial dice qué versión se entregó al cliente y quién la marcó", async () => {
  mocks.api.list.mockResolvedValue([
    {...source, delivered_at: "2026-10-02T09:00:00Z", delivered_by_name: "Nacho"},
    {...source, id: 20, client_id: 2, client_name: "Other", delivered_at: null, delivered_by_name: null},
  ])
  setup()
  const delivered = (await screen.findByRole("link", {name: "Acme"})).closest("tr") as HTMLElement
  expect(within(delivered).getByText("Entregado")).toBeInTheDocument()
  expect(within(delivered).getByText(/2 oct · Nacho/)).toBeInTheDocument()
  const pending = screen.getByRole("link", {name: "Other"}).closest("tr") as HTMLElement
  expect(within(pending).getByText("Sin entregar")).toBeInTheDocument()
})
it("marca como entregado desde la lista, con confirmación (antes sólo se veía 'enviado' deshabilitado)", async () => {
  mocks.api.list.mockResolvedValue([
    {...source, delivered_at: "2026-10-02T09:00:00Z", delivered_by_name: "Nacho"},
    {...source, id: 20, client_id: 2, client_name: "Other", delivered_at: null, delivered_by_name: null},
  ])
  mocks.deliver.mockResolvedValue({})
  setup()
  const delivered = (await screen.findByRole("link", {name: "Acme"})).closest("tr") as HTMLElement
  expect(within(delivered).queryByRole("button", {name: /Marcar como entregado/})).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", {name: "Marcar como entregado el reporte de Other (versión #20)"}))
  expect(mocks.deliver).not.toHaveBeenCalled()
  const confirm = within(screen.getByRole("dialog")).getByRole("button", {name: "Confirmar entrega"})
  // Es una acción positiva: el botón no va en rojo de borrar.
  expect(confirm).toHaveClass("bg-brand")
  expect(confirm).not.toHaveClass("bg-destructive")
  fireEvent.click(confirm)
  await waitFor(() => expect(mocks.deliver).toHaveBeenCalledWith(20, "confirmed", expect.any(String)))
  await waitFor(() => expect(mocks.api.list.mock.calls.length).toBeGreaterThan(1))
})
it("la opción histórica 'enviado' sólo aparece en las versiones que ya la tienen", async () => {
  mocks.api.list.mockResolvedValue([source, {...source, id: 20, client_id: 2, client_name: "Other", status: "sent"}])
  setup()
  const draft = await screen.findByLabelText("Estado histórico de versión #10")
  expect(within(draft).queryByRole("option", {name: /enviado/})).not.toBeInTheDocument()
  const old = screen.getByLabelText("Estado histórico de versión #20")
  expect(within(old).getByRole("option", {name: "Marcado como enviado (histórico)"})).toBeDisabled()
})
