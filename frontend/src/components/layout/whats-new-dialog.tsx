import { useState } from "react"
import { useAuth } from "@/context/auth-context"
import { usersApi } from "@/lib/api"
import { APP_NEWS, pendingNews } from "@/lib/app-news"
import { useBusinessDate } from "@/hooks/use-business-date"
import { AppNewsDialog } from "./app-news-dialog"

/** Novedades de la app: salen una vez por persona al entrar (ver `lib/app-news.ts`). */
export function WhatsNewDialog() {
  const { user, hasPermission, refreshUser } = useAuth()
  const today = useBusinessDate()
  // Las que se cierran en esta visita, por si el guardado tarda: así sale la siguiente.
  const [closed, setClosed] = useState<string[]>([])
  if (!user || user.onboarding_completed === false) return null
  const seen = closed.at(-1) ?? user.preferences?.news_seen
  const news = pendingNews(seen, (module) => hasPermission(module), APP_NEWS, today)
  if (!news) return null

  const dismiss = () => {
    setClosed((previous) => [...previous, news.id])
    // Si falla, vuelve a salir la próxima vez: no merece un error.
    void usersApi.update(user.id, { preferences: { ...(user.preferences ?? {}), news_seen: news.id } })
      .then(() => refreshUser())
      .catch(() => undefined)
  }

  return <AppNewsDialog news={news} onClose={dismiss} hint="Puedes volver a leerlo cuando quieras en la campana → Novedades." />
}
