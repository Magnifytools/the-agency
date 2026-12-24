import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { beforeEach, expect, it, vi } from "vitest"
import { SearchPalette } from "./search-palette"

const api = vi.hoisted(() => ({ search: vi.fn() }))
const auth = vi.hoisted(() => ({ user: { id: 7 }, permissions: new Set(["clients", "projects", "tasks", "leads"]) }))
vi.mock("@/lib/api", () => ({ searchApi: api }))
vi.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: auth.user, hasPermission: (module: string) => auth.permissions.has(module) }) }))
vi.mock("@/lib/hidden-modules", () => ({ isEnabled: () => true, isHidden: () => false }))

const emptyResults = { clients: [], projects: [], tasks: [], leads: [] }

function Location() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname}</output>
}

function show(open = true, onOpenChange = vi.fn()) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><SearchPalette open={open} onOpenChange={onOpenChange} /><Location /></MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  auth.user = { id: 7 }
  auth.permissions = new Set(["clients", "projects", "tasks", "leads"])
  api.search.mockReset()
  api.search.mockResolvedValue(emptyResults)
})

it("shows loading and a retryable error instead of an empty result", async () => {
  api.search.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ clients: [{ id: 1, name: "Acme", company: null }], projects: [], tasks: [], leads: [] })
  show()
  await userEvent.type(screen.getByRole("textbox", { name: "Buscar" }), "ac")
  expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo buscar")
  await userEvent.click(screen.getByRole("button", { name: "Reintentar" }))
  await waitFor(() => expect(screen.getByText("Acme")).toBeInTheDocument())
})

it("moves one result at a time and navigates only the selected result", async () => {
  api.search.mockResolvedValue({
    ...emptyResults,
    clients: [
      { id: 1, name: "Acme", company: null },
      { id: 2, name: "Beta", company: null },
      { id: 3, name: "Cobalto", company: null },
    ],
  })
  show()
  const input = screen.getByRole("textbox", { name: "Buscar" })
  await userEvent.type(input, "ac")
  expect(await screen.findByText("Beta")).toBeInTheDocument()
  await userEvent.keyboard("{ArrowDown}")
  expect(screen.getByRole("button", { name: "Beta" })).toHaveClass("bg-brand/10")
  await userEvent.keyboard("{Enter}")
  expect(screen.getByTestId("location")).toHaveTextContent("/clients/2")
})

it("traps focus in the shared dialog and restores it after Escape", async () => {
  function Harness() {
    const [open, setOpen] = useState(false)
    return <><button onClick={() => setOpen(true)}>Abrir búsqueda</button><SearchPalette open={open} onOpenChange={setOpen} /></>
  }
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Harness /></MemoryRouter></QueryClientProvider>)
  const opener = screen.getByRole("button", { name: "Abrir búsqueda" })
  opener.focus()
  await userEvent.click(opener)
  const input = await screen.findByRole("textbox", { name: "Buscar" })
  await waitFor(() => expect(input).toHaveFocus())
  screen.getByRole("button", { name: "Cerrar" }).focus()
  await userEvent.keyboard("{Escape}")
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  expect(opener).toHaveFocus()
})

it("does not retain results when the identity changes", async () => {
  let resolveSecondSearch: ((value: typeof emptyResults) => void) | undefined
  api.search
    .mockResolvedValueOnce({ ...emptyResults, clients: [{ id: 1, name: "Acme", company: null }] })
    .mockImplementationOnce(() => new Promise((resolve) => { resolveSecondSearch = resolve }))
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><SearchPalette open onOpenChange={vi.fn()} /><Location /></MemoryRouter>
    </QueryClientProvider>,
  )
  await userEvent.type(screen.getByRole("textbox", { name: "Buscar" }), "ac")
  expect(await screen.findByText("Acme")).toBeInTheDocument()

  auth.user = { id: 8 }
  rendered.rerender(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><SearchPalette open onOpenChange={vi.fn()} /><Location /></MemoryRouter>
    </QueryClientProvider>,
  )
  expect(await within(screen.getByRole("dialog")).findByRole("status")).toHaveTextContent("Buscando")
  expect(screen.queryByText("Acme")).not.toBeInTheDocument()
  resolveSecondSearch?.(emptyResults)
})

it("does not retain results when the active permissions change", async () => {
  let resolveSecondSearch: ((value: typeof emptyResults) => void) | undefined
  api.search
    .mockResolvedValueOnce({ ...emptyResults, clients: [{ id: 1, name: "Acme", company: null }] })
    .mockImplementationOnce(() => new Promise((resolve) => { resolveSecondSearch = resolve }))
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><SearchPalette open onOpenChange={vi.fn()} /><Location /></MemoryRouter>
    </QueryClientProvider>,
  )
  await userEvent.type(screen.getByRole("textbox", { name: "Buscar" }), "ac")
  expect(await screen.findByText("Acme")).toBeInTheDocument()

  auth.permissions = new Set(["tasks"])
  rendered.rerender(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><SearchPalette open onOpenChange={vi.fn()} /><Location /></MemoryRouter>
    </QueryClientProvider>,
  )
  expect(await within(screen.getByRole("dialog")).findByRole("status")).toHaveTextContent("Buscando")
  expect(screen.queryByText("Acme")).not.toBeInTheDocument()
  resolveSecondSearch?.(emptyResults)
})

it("does not navigate a cached result while a refetch error is visible", async () => {
  api.search.mockResolvedValueOnce({ ...emptyResults, clients: [{ id: 1, name: "Acme", company: null }] })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><SearchPalette open onOpenChange={vi.fn()} /><Location /></MemoryRouter>
    </QueryClientProvider>,
  )
  const input = screen.getByRole("textbox", { name: "Buscar" })
  await userEvent.type(input, "ac")
  expect(await screen.findByText("Acme")).toBeInTheDocument()
  api.search.mockRejectedValueOnce(new Error("offline"))
  await queryClient.invalidateQueries({ queryKey: ["global-search"] })
  expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo buscar")
  input.focus()
  await userEvent.keyboard("{Enter}")
  expect(screen.getByTestId("location")).toHaveTextContent("/")
})
import { useState } from "react"

it("encuentra reportes y notas, y ofrece ir a la pantalla que casa con lo escrito", async () => {
  auth.permissions = new Set(["clients", "tasks", "digests"])
  api.search.mockResolvedValue({ ...emptyResults, digests: [{ id: 41, client_name: "Sage", period_start: "2026-09-01", period_end: "2026-09-30" }], notes: [{ id: 3, text: "Llamar a Sage por el informe", status: "pending" }] })
  show()
  await userEvent.type(screen.getByRole("textbox", { name: "Buscar" }), "resum")
  expect(await screen.findByRole("button", { name: /Reporte de Sage/ })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: /Llamar a Sage por el informe/ })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: /^Reportes(?! de)/ })).toBeInTheDocument()
})

it("finds client documentation: notes open in the client and Drive in another tab", async () => {
  const open = vi.spyOn(window, "open").mockReturnValue(null)
  api.search.mockResolvedValue({ ...emptyResults, docs: [
    { kind: "drive", id: 5, title: "Carpeta de Drive", topic: null, url: "https://drive.google.com/drive/folders/1", client_id: 5, client_name: "Sage" },
    { kind: "note", id: 3, title: "Tono de voz", topic: "Diseño", url: null, client_id: 5, client_name: "Sage" },
  ] })
  show()
  await userEvent.type(screen.getByRole("textbox", { name: "Buscar" }), "sage")
  await userEvent.click(await screen.findByRole("button", { name: /Carpeta de Drive/ }))
  expect(open).toHaveBeenCalledWith("https://drive.google.com/drive/folders/1", "_blank", "noopener,noreferrer")
  expect(screen.getByTestId("location")).toHaveTextContent("/")
  await userEvent.click(screen.getByRole("button", { name: /Tono de voz.*Sage · Diseño/ }))
  expect(screen.getByTestId("location")).toHaveTextContent("/clients/5")
  open.mockRestore()
})
