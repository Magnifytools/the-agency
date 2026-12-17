import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { Sparkles } from "lucide-react"
import { useAuth } from "@/context/auth-context"
import { usersApi } from "@/lib/api"
import { pendingNews } from "@/lib/app-news"
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"

/** Novedades de la app: salen una vez por persona al entrar (ver `lib/app-news.ts`). */
export function WhatsNewDialog() {
  const { user, hasPermission, refreshUser } = useAuth()
  const navigate = useNavigate()
  const [closed, setClosed] = useState<string | null>(null)
  if (!user || user.onboarding_completed === false) return null
  const news = pendingNews(user.preferences?.news_seen, (module) => hasPermission(module))
  if (!news || closed === news.id) return null

  const dismiss = () => {
    setClosed(news.id)
    // Si falla, vuelve a salir la próxima vez: no merece un error.
    void usersApi.update(user.id, { preferences: { ...(user.preferences ?? {}), news_seen: news.id } })
      .then(() => refreshUser())
      .catch(() => undefined)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && dismiss()}>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Sparkles className="h-5 w-5 text-brand" /> {news.title}</DialogTitle>
        <p className="text-sm text-muted-foreground">{news.intro}</p>
      </DialogHeader>
      <ol className="mt-2 space-y-3">
        {news.items.map((item, index) => (
          <li key={item.title} className="flex gap-3">
            <span aria-hidden className="mono flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">{index + 1}</span>
            <div>
              <p className="text-sm font-medium">{item.title}</p>
              <p className="text-sm text-muted-foreground">{item.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-6 flex justify-end gap-2">
        {news.link && (
          <Button variant="outline" onClick={() => { dismiss(); navigate(news.link!.href) }}>{news.link.label}</Button>
        )}
        <Button autoFocus onClick={dismiss}>Entendido</Button>
      </div>
    </Dialog>
  )
}
