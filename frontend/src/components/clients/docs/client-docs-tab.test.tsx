import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, expect, it, vi } from "vitest"
import { ClientDocsTab } from "./client-docs-tab"

const mocks = vi.hoisted(() => ({
  canWrite: true,
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  files: vi.fn(), upload: vi.fn(), updateFile: vi.fn(), deleteFile: vi.fn(), updateClient: vi.fn(),
}))
vi.mock("@/context/auth-context", () => ({ useAuth: () => ({ hasPermission: (_m: string, write = false) => !write || mocks.canWrite }) }))
vi.mock("@/lib/api", () => ({
  api: mocks.api,
  clientsApi: {
    update: mocks.updateClient,
    documents: {
      list: mocks.files, upload: mocks.upload, update: mocks.updateFile, delete: mocks.deleteFile,
      downloadUrl: (client: number, id: number) => `/api/clients/${client}/documents/${id}/download`,
    },
  },
}))

const stamp = { client_id: 5, created_at: "2026-12-20T10:00:00", updated_at: "2026-12-21T10:00:00", updated_by_name: "Ana" }
const note = { ...stamp, id: 1, kind: "note", topic: "Diseño", title: "Tono de voz", body: "De tú.\nVer https://sage.com/guia.", url: null, pinned: false }
const link = { ...stamp, id: 2, kind: "link", topic: "General", title: "Brief", body: null, url: "https://docs.google.com/d/1", pinned: false }
const pdf = { id: 1, client_id: 5, name: "contrato.pdf", topic: null, description: "Firmado", mime_type: "application/pdf", size_bytes: 2048, created_at: "2026-12-20T10:00:00" }

function show(url = "/", client: Record<string, unknown> = {}) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}><ClientDocsTab client={{ id: 5, name: "Sage", drive_url: null, ...client } as never} /></MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.canWrite = true
  mocks.api.get.mockResolvedValue({ data: [note, link] })
  mocks.files.mockResolvedValue([pdf])
  for (const fn of [mocks.api.post, mocks.api.patch, mocks.api.delete]) fn.mockResolvedValue({ data: note })
  for (const fn of [mocks.upload, mocks.updateFile, mocks.deleteFile, mocks.updateClient]) fn.mockResolvedValue({})
})

it("ordena por temas, abre las notas y los enlaces de su texto se pueden pulsar", async () => {
  show()
  const general = within(await screen.findByRole("region", { name: "General" }))
  expect(general.getByRole("link", { name: "Brief" })).toHaveAttribute("href", "https://docs.google.com/d/1")
  expect(general.getByRole("link", { name: "contrato.pdf" })).toHaveAttribute("href", "/api/clients/5/documents/1/download")
  const toggle = screen.getByRole("button", { name: "Tono de voz" })
  expect(toggle).toHaveAttribute("aria-expanded", "false")
  await userEvent.click(toggle)
  expect(screen.getByRole("link", { name: "https://sage.com/guia" })).toHaveAttribute("target", "_blank")
})

it("busca dentro y filtra por tema", async () => {
  show()
  await userEvent.type(await screen.findByRole("searchbox", { name: "Buscar en la documentación" }), "firmado")
  expect(screen.getByText("contrato.pdf")).toBeInTheDocument()
  expect(screen.queryByText("Brief")).not.toBeInTheDocument()
  await userEvent.clear(screen.getByRole("searchbox"))
  await userEvent.click(within(screen.getByRole("group", { name: "Temas" })).getByRole("button", { name: /Diseño/ }))
  expect(screen.queryByText("Brief")).not.toBeInTheDocument()
  expect(screen.getByText("Tono de voz")).toBeInTheDocument()
})

it("lo que llega del buscador sale señalado y abierto", async () => {
  show("/clients/5?tab=documentacion&doc=doc-1")
  expect(await screen.findByRole("button", { name: "Tono de voz" })).toHaveAttribute("aria-expanded", "true")
  expect(screen.getByText("contrato.pdf").closest("li")).not.toHaveAttribute("aria-current")
})

it("crea una nota en el tema abierto y pregunta antes de descartar lo escrito", async () => {
  show()
  await userEvent.click(within(await screen.findByRole("group", { name: "Temas" })).getByRole("button", { name: /Diseño/ }))
  await userEvent.click(screen.getByRole("button", { name: "Nota" }))
  expect(screen.getByLabelText("Tema")).toHaveValue("Diseño")
  await userEvent.type(screen.getByLabelText("Título"), "Colores")
  await userEvent.click(screen.getByRole("button", { name: "Cancelar" }))
  await userEvent.click(await screen.findByRole("button", { name: "Seguir editando" }))
  await userEvent.type(screen.getByLabelText("Texto"), "Verde")
  await userEvent.click(screen.getByRole("button", { name: "Guardar" }))
  await waitFor(() => expect(mocks.api.post).toHaveBeenCalledWith("/clients/5/docs", { kind: "note", url: null, title: "Colores", topic: "Diseño", body: "Verde" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
})

it("sube un archivo con su tema", async () => {
  show()
  await userEvent.click(await screen.findByRole("button", { name: "Archivo" }))
  const file = new File(["x"], "acta.pdf", { type: "application/pdf" })
  await userEvent.upload(screen.getByLabelText("Archivo", { selector: "input" }), file)
  await userEvent.clear(screen.getByLabelText("Tema"))
  await userEvent.type(screen.getByLabelText("Tema"), "Reuniones")
  await userEvent.click(screen.getByRole("button", { name: "Subir" }))
  await waitFor(() => expect(mocks.upload).toHaveBeenCalledWith(5, file, undefined, expect.any(Function), "Reuniones"))
})

it("fija, y al eliminar dice si se puede deshacer", async () => {
  show()
  await userEvent.click(await screen.findByRole("button", { name: "Acciones de Brief" }))
  await userEvent.click(screen.getByRole("menuitem", { name: "Fijar arriba" }))
  await waitFor(() => expect(mocks.api.patch).toHaveBeenCalledWith("/clients/5/docs/2", { pinned: true }))
  await userEvent.click(screen.getByRole("button", { name: "Acciones de contrato.pdf" }))
  await userEvent.click(screen.getByRole("menuitem", { name: "Eliminar" }))
  expect(screen.getByRole("dialog")).toHaveTextContent("no se pueden recuperar")
  await userEvent.click(screen.getByRole("button", { name: "Eliminar" }))
  await waitFor(() => expect(mocks.deleteFile).toHaveBeenCalledWith(5, 1))
  expect(mocks.api.delete).not.toHaveBeenCalled()
})

it("guarda la carpeta de Drive y la abre en otra pestaña", async () => {
  const view = show()
  await userEvent.click(screen.getByRole("button", { name: "Añadir enlace" }))
  await userEvent.type(screen.getByLabelText("Enlace de la carpeta de Drive"), "https://drive.google.com/drive/folders/1")
  await userEvent.click(screen.getByRole("button", { name: "Guardar" }))
  await waitFor(() => expect(mocks.updateClient).toHaveBeenCalledWith(5, { drive_url: "https://drive.google.com/drive/folders/1" }))
  view.unmount()
  show("/", { drive_url: "https://drive.google.com/drive/folders/1" })
  expect(screen.getByRole("link", { name: "Abrir en Drive" })).toHaveAttribute("href", "https://drive.google.com/drive/folders/1")
})

it("quien sólo lee ve todo y no puede cambiar nada", async () => {
  mocks.canWrite = false
  show()
  expect(await screen.findByText("Brief")).toBeInTheDocument()
  for (const name of ["Nota", "Enlace", "Archivo", "Añadir enlace"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole("button", { name: "Acciones de Brief" }))
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Copiar enlace"])
  expect(screen.queryByRole("button", { name: "Acciones de contrato.pdf" })).not.toBeInTheDocument()
})

it("si falla una parte, lo dice y enseña la otra", async () => {
  mocks.api.get.mockRejectedValue(new Error("offline"))
  show()
  expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo cargar toda la documentación")
  expect(await screen.findByText("contrato.pdf")).toBeInTheDocument()
})
