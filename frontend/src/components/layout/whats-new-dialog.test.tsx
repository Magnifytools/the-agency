import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { APP_NEWS, pendingNews, type AppNews } from "@/lib/app-news"
import { WhatsNewDialog } from "./whats-new-dialog"

const auth = vi.hoisted(() => ({
  user: null as null | Record<string, unknown>,
  hasPermission: vi.fn(() => true),
  refreshUser: vi.fn(async () => undefined),
}))
const update = vi.hoisted(() => vi.fn())
vi.mock("@/context/auth-context", () => ({ useAuth: () => auth }))
vi.mock("@/lib/api", () => ({ usersApi: { update } }))
vi.mock("@/hooks/use-business-date", () => ({ useBusinessDate: () => "2026-12-20" }))

const news = (id: string, module?: string, date = "2030-01-01"): AppNews => ({ id, date, title: id, intro: "", items: [], module })

describe("pendingNews", () => {
  const all = () => true
  it("da la más antigua de las que no ha visto, para enseñarlas en orden", () => {
    expect(pendingNews(undefined, all, [news("b"), news("a")])?.id).toBe("a")
    expect(pendingNews("a", all, [news("b"), news("a")])?.id).toBe("b")
    expect(pendingNews("b", all, [news("b"), news("a")])).toBeNull()
  })
  it("salta las de módulos que no puede leer", () => {
    expect(pendingNews(undefined, (m) => m !== "projects", [news("b"), news("a", "projects")])?.id).toBe("b")
    expect(pendingNews("b", (m) => m !== "projects", [news("b", "projects"), news("a")])).toBeNull()
  })
  it("no enseña las de hace más de un mes", () => {
    const list = [news("b", undefined, "2026-12-10"), news("a", undefined, "2026-10-01")]
    expect(pendingNews(undefined, all, list, "2026-12-20")?.id).toBe("b")
    expect(pendingNews(undefined, all, list, "2027-02-01")).toBeNull()
  })
})

describe("WhatsNewDialog", () => {
  beforeEach(() => {
    update.mockReset().mockResolvedValue({})
    auth.refreshUser.mockClear()
    auth.hasPermission.mockReturnValue(true)
  })

  const renderIt = () => render(<MemoryRouter><WhatsNewDialog /></MemoryRouter>)

  it("enseña las novedades pendientes en orden y guarda cada una como vista sin perder las preferencias", async () => {
    const [latest, previous, seen] = APP_NEWS
    auth.user = { id: 3, onboarding_completed: true, preferences: { shortcuts: { search: "k" }, news_seen: seen.id } }
    renderIt()
    expect(screen.getByRole("dialog")).toHaveTextContent(previous.title)
    fireEvent.click(screen.getByRole("button", { name: "Entendido" }))
    await waitFor(() => expect(update).toHaveBeenCalledWith(3, {
      preferences: { shortcuts: { search: "k" }, news_seen: previous.id },
    }))
    expect(screen.getByRole("dialog")).toHaveTextContent(latest.title)
    fireEvent.click(screen.getByRole("button", { name: "Entendido" }))
    expect(screen.queryByRole("dialog")).toBeNull()
    await waitFor(() => expect(update).toHaveBeenLastCalledWith(3, {
      preferences: { shortcuts: { search: "k" }, news_seen: latest.id },
    }))
    await waitFor(() => expect(auth.refreshUser).toHaveBeenCalled())
  })

  it("quien ya vio la hoja de ruta sólo ve la de Google Business", () => {
    auth.user = { id: 3, onboarding_completed: true, preferences: { news_seen: "2026-12-hoja-de-ruta" } }
    renderIt()
    expect(screen.getByRole("dialog")).toHaveTextContent("Google Business")
  })

  it("no sale si ya la vio, sin permiso o con el perfil por completar", () => {
    auth.user = { id: 3, onboarding_completed: true, preferences: { news_seen: APP_NEWS[0].id } }
    const { unmount } = renderIt()
    expect(screen.queryByRole("dialog")).toBeNull()
    unmount()
    auth.user = { id: 3, onboarding_completed: false, preferences: {} }
    renderIt()
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})
