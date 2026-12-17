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

const news = (id: string, module?: string): AppNews => ({ id, date: "2030-01-01", title: id, intro: "", items: [], module })

describe("pendingNews", () => {
  const all = () => true
  it("da la última que no ha visto", () => {
    expect(pendingNews(undefined, all, [news("b"), news("a")])?.id).toBe("b")
    expect(pendingNews("a", all, [news("b"), news("a")])?.id).toBe("b")
    expect(pendingNews("b", all, [news("b"), news("a")])).toBeNull()
  })
  it("salta las de módulos que no puede leer", () => {
    expect(pendingNews(undefined, (m) => m !== "projects", [news("b", "projects"), news("a")])?.id).toBe("a")
    expect(pendingNews("b", (m) => m !== "projects", [news("b", "projects"), news("a")])).toBeNull()
  })
})

describe("WhatsNewDialog", () => {
  beforeEach(() => {
    update.mockReset().mockResolvedValue({})
    auth.refreshUser.mockClear()
    auth.hasPermission.mockReturnValue(true)
  })

  const renderIt = () => render(<MemoryRouter><WhatsNewDialog /></MemoryRouter>)

  it("sale una vez y al cerrarla se guarda como vista sin perder las preferencias", async () => {
    auth.user = { id: 3, onboarding_completed: true, preferences: { shortcuts: { search: "k" } } }
    renderIt()
    expect(screen.getByRole("dialog")).toHaveTextContent(APP_NEWS[0].title)
    expect(screen.getByText("Pegar plan")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Entendido" }))
    expect(screen.queryByRole("dialog")).toBeNull()
    await waitFor(() => expect(update).toHaveBeenCalledWith(3, {
      preferences: { shortcuts: { search: "k" }, news_seen: APP_NEWS[0].id },
    }))
    await waitFor(() => expect(auth.refreshUser).toHaveBeenCalled())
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
