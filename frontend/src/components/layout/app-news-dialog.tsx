import { useNavigate } from "react-router-dom"
import { Sparkles } from "lucide-react"
import type { AppNews } from "@/lib/app-news"
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"

/** Una novedad de la app: la misma ventana al entrar y al releerla desde la campana. */
export function AppNewsDialog({ news, onClose, hint }: { news: AppNews; onClose: () => void; hint?: string }) {
  const navigate = useNavigate()
  return (
    <Dialog key={news.id} open onOpenChange={(open) => !open && onClose()}>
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
      {hint && <p className="mt-4 text-xs text-muted-foreground">{hint}</p>}
      <div className="mt-6 flex justify-end gap-2">
        {news.link && (
          <Button variant="outline" onClick={() => { onClose(); navigate(news.link!.href) }}>{news.link.label}</Button>
        )}
        <Button autoFocus onClick={onClose}>Entendido</Button>
      </div>
    </Dialog>
  )
}
