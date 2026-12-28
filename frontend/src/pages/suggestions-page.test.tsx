import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, expect, it, vi } from "vitest"
import SuggestionsPage from "./suggestions-page"
import { SuggestionButton } from "@/components/layout/suggestion-button"

const api = vi.hoisted(() => ({
  list: vi.fn(), send: vi.fn(), update: vi.fn(),
  imageUrl: (id: number, imageId: number) => `/api/suggestions/${id}/images/${imageId}`,
}))
const auth = vi.hoisted(() => ({ isAdmin: true }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }))
vi.mock("@/lib/api", () => ({ suggestionsApi: api }))
vi.mock("@/context/auth-context", () => ({ useAuth: () => ({ isAdmin: auth.isAdmin }) }))
vi.mock("sonner", () => ({ toast }))

const open = {
  id: 3, text: "Al subir un informe en HTML no pasa nada", page_path: "/clients/12?tab=contexto",
  author_id: 2, author_name: "Nacho", created_at: new Date().toISOString(), done_at: null, done_by_name: null,
  images: [] as { id: number; name: string; size_bytes: number }[],
}

function setup(ui: React.ReactNode, url = "/sugerencias") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter></QueryClientProvider>)
}

beforeEach(() => {
  vi.clearAllMocks()
  let n = 0
  URL.createObjectURL = vi.fn(() => `blob:preview-${++n}`)
  URL.revokeObjectURL = vi.fn()
  auth.isAdmin = true
  api.list.mockResolvedValue([open])
  api.send.mockResolvedValue({ ...open, id: 4 })
  api.update.mockResolvedValue({ ...open, done_at: new Date().toISOString(), done_by_name: "David" })
})

it("lets an admin see who sent what from where and mark it as done", async () => {
  setup(<SuggestionsPage />)
  const row = (await screen.findByText(open.text)).closest("li")!
  expect(within(row).getByText(/Nacho/)).toBeInTheDocument()
  expect(within(row).getByRole("link", { name: open.page_path })).toHaveAttribute("href", open.page_path)
  expect(api.list).toHaveBeenCalledWith("open")

  await userEvent.click(within(row).getByRole("button", { name: "Marcar como hecha" }))
  await waitFor(() => expect(api.update).toHaveBeenCalledWith(3, { done: true }))
  expect(toast.success).toHaveBeenCalledWith("Marcada como hecha")

  await userEvent.click(screen.getByRole("button", { name: "Hechas" }))
  await waitFor(() => expect(api.list).toHaveBeenLastCalledWith("done"))
})

it("shows members their own suggestions without the done button", async () => {
  auth.isAdmin = false
  api.list.mockResolvedValue([{ ...open, done_at: new Date().toISOString(), done_by_name: "David" }])
  setup(<SuggestionsPage />)
  expect(await screen.findByText(/Hecha por David/)).toBeInTheDocument()
  expect(screen.queryByRole("button", { name: /Marcar como hecha|Reabrir/ })).not.toBeInTheDocument()
})

it("sends a suggestion from the floating button with the page it was written on", async () => {
  setup(<SuggestionButton />, "/clients/12?tab=contexto&token=omitido")
  await userEvent.click(screen.getByRole("button", { name: "Sugerencias" }))
  const dialog = screen.getByRole("dialog")
  const send = within(dialog).getByRole("button", { name: "Enviar" })
  expect(send).toBeDisabled()

  await userEvent.type(within(dialog).getByRole("textbox"), "  Poder subir ZIP  ")
  await userEvent.click(send)
  await waitFor(() => expect(api.send).toHaveBeenCalledWith("Poder subir ZIP", "/clients/12?tab=contexto", [], expect.any(String)))
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  expect(toast.success).toHaveBeenCalledWith("Sugerencia enviada. ¡Gracias!", expect.anything())
})

it("keeps the text and says why when sending fails", async () => {
  api.send.mockRejectedValue(new Error("Sin conexión"))
  setup(<SuggestionButton />)
  await userEvent.click(screen.getByRole("button", { name: "Sugerencias" }))
  await userEvent.type(screen.getByRole("textbox"), "Idea")
  await userEvent.click(screen.getByRole("button", { name: "Enviar" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("Sin conexión")
  expect(screen.getByRole("textbox")).toHaveValue("Idea")
})


const png = (name = "captura.png", size = 10) => new File([new Uint8Array(size)], name, { type: "image/png" })

it("shows the screenshots of a suggestion as thumbnails that open the full image", async () => {
  api.list.mockResolvedValue([{ ...open, images: [{ id: 9, name: "captura.png", size_bytes: 10 }] }])
  setup(<SuggestionsPage />)
  const img = await screen.findByAltText("captura.png")
  expect(img).toHaveAttribute("src", "/api/suggestions/3/images/9")
  expect(img.closest("a")).toHaveAttribute("href", "/api/suggestions/3/images/9")
})

it("attaches chosen and pasted screenshots and sends them with the suggestion", async () => {
  const user = userEvent.setup()
  setup(<SuggestionButton />, "/tasks")
  await user.click(screen.getByRole("button", { name: /Sugerencias/ }))
  await user.type(screen.getByRole("textbox"), "Mira este fallo")
  await user.upload(screen.getByLabelText("Adjuntar archivos"), png("elegida.png"))
  const pasted = png("pegada.png")
  const event = new Event("paste", { bubbles: true, cancelable: true })
  Object.defineProperty(event, "clipboardData", { value: { files: [pasted] } })
  screen.getByRole("textbox").dispatchEvent(event)
  const list = await screen.findByRole("list", { name: "Archivos adjuntos" })
  expect(within(list).getAllByRole("img").map((i) => i.getAttribute("alt"))).toEqual(["elegida.png", "pegada.png"])

  await user.click(screen.getByRole("button", { name: "Enviar" }))
  await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1))
  const [text, path, files] = api.send.mock.calls[0]
  expect([text, path, files.map((file: File) => file.name)]).toEqual(["Mira este fallo", "/tasks", ["elegida.png", "pegada.png"]])
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
})

it("accepts a document, rejects oversize uploads and allows removing files", async () => {
  const user = userEvent.setup()
  setup(<SuggestionButton />)
  await user.click(screen.getByRole("button", { name: "Sugerencias" }))
  const input = screen.getByLabelText("Adjuntar archivos")
  await user.upload(input, new File(["PDF"], "informe.pdf", { type: "application/pdf" }))
  expect(screen.getByText("informe.pdf")).toBeInTheDocument()
  await user.upload(input, png("enorme.png", 5 * 1024 * 1024))
  expect(screen.getByRole("alert")).toHaveTextContent("5 MB en total")
  await user.upload(input, [1, 2, 3, 4, 5].map((n) => png(`c${n}.png`)))
  expect(screen.getByRole("alert")).toHaveTextContent("hasta 5 archivos")
  await user.click(screen.getByRole("button", { name: "Quitar informe.pdf" }))
  expect(screen.queryByText("informe.pdf")).not.toBeInTheDocument()
})

it("keeps attachments and the same request ID when retrying a failed send", async () => {
  const user = userEvent.setup()
  api.send.mockRejectedValueOnce(new Error("Sin conexión"))
  setup(<SuggestionButton />)
  await user.click(screen.getByRole("button", { name: "Sugerencias" }))
  await user.type(screen.getByRole("textbox"), "Con captura")
  await user.upload(screen.getByLabelText("Adjuntar archivos"), png("a.png"))
  await user.click(screen.getByRole("button", { name: "Enviar" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("Sin conexión")
  expect(screen.getByAltText("a.png")).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Enviar" }))
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
  expect(api.send.mock.calls[0][3]).toBe(api.send.mock.calls[1][3])
})
