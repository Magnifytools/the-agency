import { useEffect, useId, useRef, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useLocation, useNavigate } from "react-router-dom"
import { Lightbulb, Loader2, Paperclip, X } from "lucide-react"
import { toast } from "sonner"
import { suggestionsApi } from "@/lib/api"
import { suggestionKeys } from "@/lib/query-keys"
import { getErrorMessage } from "@/lib/utils"
import { useAuth } from "@/context/auth-context"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"

import { FILE_TYPES, MAX_FILES, validateSuggestionFiles } from "@/lib/suggestion-files"

const MAX_TEXT = 4000

export function SuggestionDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { pathname, search } = useLocation()
  if (!open) return null
  return <SuggestionForm origin={{ pathname, search }} onClose={() => onOpenChange(false)} />
}

function SuggestionForm({ origin, onClose }: { origin: { pathname: string; search: string }; onClose: () => void }) {
  const [pagePath] = useState(() => {
    const params = new URLSearchParams()
    for (const [key, value] of new URLSearchParams(origin.search)) {
      if ((key === "tab" || key === "view") && /^[a-z0-9_-]+$/i.test(value)) params.append(key, value)
    }
    return origin.pathname + (params.size ? `?${params}` : "")
  })
  const [text, setText] = useState("")
  const [files, setFiles] = useState<File[]>([])
  const [problem, setProblem] = useState("")
  const requestId = useRef<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const textId = useId()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { isAdmin } = useAuth()

  function addFiles(incoming: File[]) {
    const next = [...files, ...incoming]
    const validation = validateSuggestionFiles(next)
    setProblem(validation)
    if (validation) return
    requestId.current = null
    setFiles(next)
  }

  const send = useMutation({
    mutationFn: (id: string) => suggestionsApi.send(text.trim(), pagePath, files, id),
    onSuccess: () => {
      onClose()
      void queryClient.invalidateQueries({ queryKey: suggestionKeys.all })
      toast.success("Sugerencia enviada. ¡Gracias!", {
        action: { label: isAdmin ? "Ver todas" : "Ver las mías", onClick: () => navigate("/sugerencias") },
      })
    },
  })

  return (
    <Dialog open onOpenChange={() => { if (!send.isPending) onClose() }}>
      <DialogHeader><DialogTitle>Enviar sugerencia</DialogTitle></DialogHeader>
      <form onSubmit={(event) => {
        event.preventDefault()
        if (!text.trim() || send.isPending) return
        requestId.current ??= crypto.randomUUID()
        send.mutate(requestId.current)
      }} onPaste={(event) => {
        const pasted = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/"))
        if (pasted.length && !send.isPending) {
          event.preventDefault()
          addFiles(pasted)
        }
      }}>
        <DialogContent>
          <div className="space-y-2">
            <label htmlFor={textId} className="text-sm font-medium">¿Qué mejorarías?</label>
            <Textarea id={textId} value={text} onChange={(event) => {
              requestId.current = null
              setText(event.target.value)
            }} rows={5} maxLength={MAX_TEXT} disabled={send.isPending} autoFocus />
            <p className="break-all text-xs text-muted-foreground">Desde <span className="font-medium">{pagePath}</span></p>
          </div>
          <div className="space-y-2">
            <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()} disabled={send.isPending || files.length === MAX_FILES}>
              <Paperclip className="mr-1 h-4 w-4" /> Adjuntar archivos
            </Button>
            <p className="text-xs text-muted-foreground">Hasta 5 archivos y 5 MB en total. También puedes pegar una captura.</p>
            <input ref={fileInput} type="file" accept={FILE_TYPES} multiple className="hidden" aria-label="Adjuntar archivos" onChange={(event) => {
              addFiles(Array.from(event.target.files ?? []))
              event.target.value = ""
            }} />
            {files.length > 0 && <ul aria-label="Archivos adjuntos" className="space-y-1">
              {files.map((file, index) => <li className="flex items-center justify-between gap-2 text-sm" key={`${index}-${file.name}`}>
                <AttachmentPreview file={file} />
                <Button type="button" variant="ghost" size="sm" aria-label={`Quitar ${file.name}`} disabled={send.isPending} onClick={() => {
                  requestId.current = null
                  setProblem("")
                  setFiles(files.filter((_, position) => position !== index))
                }}><X className="h-4 w-4" /></Button>
              </li>)}
            </ul>}
            {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
            {send.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(send.error, "No se pudo enviar la sugerencia.")}</p>}
          </div>
        </DialogContent>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={send.isPending}>Cancelar</Button>
          <Button type="submit" disabled={!text.trim() || send.isPending}>
            {send.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            {send.isPending ? "Enviando…" : "Enviar"}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}

function AttachmentPreview({ file }: { file: File }) {
  const preview = useRef<HTMLImageElement>(null)
  const isImage = ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.type)
  useEffect(() => {
    const image = preview.current
    if (!image) return
    const url = URL.createObjectURL(file)
    image.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])
  return isImage
    ? <img ref={preview} alt={file.name} className="h-16 w-24 rounded-md border border-border object-cover" />
    : <span className="break-all">{file.name}</span>
}

export function SuggestionButton() {
  const [open, setOpen] = useState(false)
  return <>
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-4 z-40 inline-flex min-h-11 items-center gap-2 rounded-full bg-brand px-4 text-sm font-semibold text-black shadow-lg hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:bottom-5 md:right-5"
    >
      <Lightbulb className="h-4 w-4" aria-hidden="true" /> Sugerencias
    </button>
    <SuggestionDialog open={open} onOpenChange={setOpen} />
  </>
}
