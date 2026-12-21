import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { SeoTimeline, SeoTimelineEvent } from "@/lib/types"
import { SeoControlTab } from "../seo-control-tab"

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  timeline: vi.fn(),
  createAnnotation: vi.fn(),
  updateAnnotation: vi.fn(),
  deleteAnnotation: vi.fn(),
  canWrite: true,
}))

vi.mock("@/lib/api", () => ({
  clientSeoApi: {
    get: mocks.get, timeline: mocks.timeline, createAnnotation: mocks.createAnnotation,
    updateAnnotation: mocks.updateAnnotation, deleteAnnotation: mocks.deleteAnnotation,
    annotations: vi.fn(), queries: vi.fn(), pages: vi.fn(), groups: vi.fn(), decay: vi.fn(), impact: vi.fn(),
  },
  tasksApi: { create: vi.fn() },
  clientBingApi: { connection: vi.fn(), check: vi.fn(), pageQueries: vi.fn() },
}))
vi.mock("@/context/auth-context", () => ({
  useAuth: () => ({ isAdmin: true, hasPermission: (_m: string, write = false) => (write ? mocks.canWrite : true) }),
}))

const client = { id: 5, name: "Cool Dreams", gsc_url: "sc-domain:cool.com" } as never

function ev(overrides: Partial<SeoTimelineEvent>): SeoTimelineEvent {
  return {
    lane: "web", row: null, kind: "manual", id: 7, date: "2026-11-20", end_date: null, title: "Plantilla nueva",
    author: "David", href: null, certainty: "confirmed", severity: null, count: null, ...overrides,
  }
}

function timeline(overrides: Partial<SeoTimeline> = {}): SeoTimeline {
  const start = Date.UTC(2026, 9, 1)
  const daily = Array.from({ length: 75 }, (_, i) => ({
    date: new Date(start + i * 86_400_000).toISOString().slice(0, 10), clicks: 100 + (i % 7), impressions: 1000,
  }))
  return {
    status: "ok", site_url: "sc-domain:cool.com",
    range: { start: daily[0].date, end: daily.at(-1)!.date }, data_end: daily.at(-1)!.date,
    daily,
    detail: { start: daily[0].date, end: daily.at(-1)!.date },
    sections: [{ key: "/cunas", label: "/cunas", total_clicks: 750, clicks: daily.map(() => 10) }],
    groups: [], groups_error: null, has_groups: false,
    events: [
      ev({}),
      ev({ lane: "google", row: "Updates", kind: "google", id: null, date: "2026-11-10", end_date: "2026-11-28",
           title: "November 2026 core update", href: "https://status.search.google.com/incidents/x", severity: "update" }),
      ev({ lane: "tecnico", row: "Canonical", kind: "web_change", id: "abc", date: "2026-11-03", title: "Canonical: Cunas",
           href: "/web/cambios/abc", severity: "critical", count: 1 }),
      ev({ lane: "tecnico", row: null, kind: "manual", id: 8, date: "2026-11-05", title: "Hreflang roto",
           certainty: "since_unknown" }),
    ],
    truncated: false, google_available: true, sources: { web: true, tasks: false },
    ...overrides,
  }
}

function Where() {
  const location = useLocation()
  return <output data-testid="where">{location.search}</output>
}

function renderTab(search = "?tab=control_seo&vista=cronograma") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/clients/5${search}`]}>
        <SeoControlTab client={client} />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.canWrite = true
  mocks.timeline.mockResolvedValue(timeline())
  mocks.createAnnotation.mockResolvedValue({ id: 9 })
  mocks.updateAnnotation.mockResolvedValue({ id: 7 })
})

describe("Cronograma", () => {
  it("se abre desde la URL sin cargar el resumen y pinta las filas con algo", async () => {
    renderTab()
    const chart = await screen.findByRole("img", { name: /Cool Dreams: clics de Google y lo que pasó/ })
    expect(mocks.get).not.toHaveBeenCalled()
    expect(mocks.timeline).toHaveBeenCalledWith(5, { months: 6 })
    expect(within(chart).getByText("Updates")).toBeInTheDocument()
    expect(within(chart).getByText("Canonical")).toBeInTheDocument()
    expect(within(chart).getByText("Secciones")).toBeInTheDocument()
    // Sin tareas en los sucesos (ni permiso), su fila no sale.
    expect(within(chart).queryByText("Tareas")).not.toBeInTheDocument()
    expect(screen.getByText(/Sin permiso de Tareas no salen las tareas/)).toBeInTheDocument()
  })

  it("la certeza se ve en el trazo", async () => {
    renderTab()
    const chart = await screen.findByRole("img", { name: /Cool Dreams/ })
    const unknown = within(chart).getByRole("button", { name: /Hreflang roto \(Lo vi ese día; no sé desde cuándo\)/ })
    expect(unknown.querySelector("[stroke-dasharray='5 3']")).not.toBeNull()
    const confirmed = within(chart).getByRole("button", { name: /Plantilla nueva$/ })
    expect(confirmed.querySelector("path")?.getAttribute("stroke-dasharray")).toBeNull()
  })

  it("cambiar de periodo pide otro tramo y lo apunta en la URL", async () => {
    const user = userEvent.setup()
    renderTab()
    await screen.findByRole("img", { name: /Cool Dreams/ })
    await user.click(screen.getByRole("button", { name: "12 meses" }))
    await waitFor(() => expect(mocks.timeline).toHaveBeenLastCalledWith(5, { months: 12 }))
    expect(screen.getByTestId("where").textContent).toContain("periodo=12")
  })

  it("ocultar una fila la quita de la gráfica", async () => {
    const user = userEvent.setup()
    renderTab()
    const chart = await screen.findByRole("img", { name: /Cool Dreams/ })
    await user.click(within(screen.getByRole("group", { name: "Filas visibles" })).getByRole("button", { name: "SEO técnico" }))
    expect(within(chart).queryByText("Canonical")).not.toBeInTheDocument()
  })

  it("el tramo de la URL se resume y se puede quitar", async () => {
    const user = userEvent.setup()
    renderTab("?tab=control_seo&vista=cronograma&caida=2026-11-01..2026-11-14")
    expect(await screen.findByText(/Tramo marcado: 1 nov – 14 nov \(14 días\)/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /Quitar tramo/ }))
    expect(screen.getByTestId("where").textContent).not.toContain("caida")
  })

  it("un suceso detectado se abre; una nota se edita", async () => {
    const user = userEvent.setup()
    renderTab()
    const chart = await screen.findByRole("img", { name: /Cool Dreams/ })
    await user.click(within(chart).getByRole("button", { name: /Canonical: Cunas/ }))
    expect(screen.getByRole("button", { name: "Abrir" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Editar" })).not.toBeInTheDocument()

    await user.click(within(chart).getByRole("button", { name: /Plantilla nueva$/ }))
    await user.click(screen.getByRole("button", { name: "Editar" }))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByLabelText("Qué pasó")).toHaveValue("Plantilla nueva")
    await user.click(within(dialog).getByLabelText(/Sospecha, falta comprobarlo/))
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(mocks.updateAnnotation).toHaveBeenCalledWith(5, 7, {
      date: "2026-11-20", end_date: null, text: "Plantilla nueva", lane: "web", certainty: "suspected",
    }))
  })

  it("con el teclado se fija un día y se añade una nota", async () => {
    const user = userEvent.setup()
    renderTab()
    const chart = await screen.findByRole("img", { name: /Cool Dreams/ })
    fireEvent.keyDown(chart, { key: "ArrowLeft" })
    await user.click(await screen.findByRole("button", { name: "Añadir nota este día" }))
    const dialog = await screen.findByRole("dialog")
    await user.type(within(dialog).getByLabelText("Qué pasó"), "Cambio de servidor")
    await user.selectOptions(within(dialog).getByLabelText("Fila"), "servidor")
    await user.click(within(dialog).getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(mocks.createAnnotation).toHaveBeenCalledWith(5, {
      date: "2026-12-13", end_date: null, text: "Cambio de servidor", lane: "servidor", certainty: "confirmed",
    }))
  })

  it("sin escritura no se añaden ni editan notas", async () => {
    mocks.canWrite = false
    const user = userEvent.setup()
    renderTab()
    const chart = await screen.findByRole("img", { name: /Cool Dreams/ })
    fireEvent.keyDown(chart, { key: "ArrowLeft" })
    expect(await screen.findByText("Nada anotado ni detectado ese día.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Añadir nota este día" })).not.toBeInTheDocument()
    await user.click(within(chart).getByRole("button", { name: /Plantilla nueva$/ }))
    expect(screen.queryByRole("button", { name: "Editar" })).not.toBeInTheDocument()
  })

  it("descarga el SVG sin el cursor", async () => {
    const create = vi.fn().mockReturnValue("blob:x")
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() })
    const user = userEvent.setup()
    renderTab()
    await screen.findByRole("img", { name: /Cool Dreams/ })
    await user.click(screen.getByRole("button", { name: /SVG/ }))
    const blob = create.mock.calls[0][0] as Blob
    const markup = await blob.text()
    expect(markup).toContain("Clics al día")
    expect(markup).toContain("Fuentes:")
    expect(markup).not.toContain("data-export")
  })

  it("sin datos de Search Console lo explica", async () => {
    mocks.timeline.mockResolvedValue({ status: "not_connected", site_url: "sc-domain:cool.com", error_code: null })
    renderTab()
    expect(await screen.findByText(/Search Console/)).toBeInTheDocument()
    expect(screen.queryByRole("img")).not.toBeInTheDocument()
  })

  it("volver a Resumen quita los parámetros del cronograma", async () => {
    mocks.get.mockResolvedValue({ status: "not_connected", site_url: null, error_code: null })
    const user = userEvent.setup()
    renderTab("?tab=control_seo&vista=cronograma&periodo=12&caida=2026-11-01..2026-11-14")
    await screen.findByRole("img", { name: /Cool Dreams/ })
    await user.click(screen.getByRole("button", { name: "Resumen" }))
    const where = screen.getByTestId("where").textContent ?? ""
    expect(where).toBe("?tab=control_seo")
    await waitFor(() => expect(mocks.get).toHaveBeenCalled())
  })
})
