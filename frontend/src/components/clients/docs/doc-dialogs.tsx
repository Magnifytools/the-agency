import { useId, useState, type FormEvent, type ReactNode } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { UploadProgress } from "@/components/ui/upload-progress"
import { useFileUpload } from "@/hooks/use-file-upload"
import { useUnsavedChangesWarning } from "@/hooks/use-unsaved-changes"
import { clientsApi } from "@/lib/api"
import { DEFAULT_TOPIC, clientDocsApi, invalidateClientDocs, type ClientDoc } from "@/lib/client-docs"
import type { ClientDocument } from "@/lib/types"
import { getErrorMessage } from "@/lib/utils"

function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function TopicField({ value, onChange, topics }: { value: string; onChange: (value: string) => void; topics: string[] }) {
  const listId = useId()
  return (
    <Field label="Tema" hint="Elige uno o escribe otro nuevo.">
      {(id) => <>
        <Input id={id} list={listId} value={value} maxLength={60} placeholder={DEFAULT_TOPIC} autoComplete="off" onChange={(e) => onChange(e.target.value)} />
        <datalist id={listId}>{topics.map((topic) => <option key={topic} value={topic} />)}</datalist>
      </>}
    </Field>
  )
}

function Buttons({ onCancel, pending, ready = true, label }: { onCancel: () => void; pending: boolean; ready?: boolean; label: string }) {
  return (
    <div className="flex justify-end gap-2 pt-1">
      <Button type="button" variant="outline" onClick={onCancel}>Cancelar</Button>
      <Button type="submit" disabled={pending || !ready}>{pending ? "Guardando…" : label}</Button>
    </div>
  )
}

/** Crear o editar una nota o un enlace. Pregunta antes de descartar lo escrito. */
export function DocEntryDialog({ clientId, kind, entry, topic: initialTopic, topics, onClose }: {
  clientId: number
  kind: "note" | "link"
  entry?: ClientDoc
  topic: string
  topics: string[]
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const start = { title: entry?.title ?? "", topic: entry?.topic ?? initialTopic, url: entry?.url ?? "", body: entry?.body ?? "" }
  const [title, setTitle] = useState(start.title)
  const [topic, setTopic] = useState(start.topic)
  const [url, setUrl] = useState(start.url)
  const [body, setBody] = useState(start.body)
  const [discarding, setDiscarding] = useState(false)
  const dirty = title !== start.title || topic !== start.topic || url !== start.url || body !== start.body
  useUnsavedChangesWarning(dirty)

  const save = useMutation({
    mutationFn: () => {
      const data = { title: title.trim(), topic: topic.trim() || DEFAULT_TOPIC, body: body.trim() || null, ...(kind === "link" ? { url: url.trim() } : {}) }
      return entry ? clientDocsApi.update(clientId, entry.id, data) : clientDocsApi.create(clientId, { kind, url: null, ...data })
    },
    onSuccess: () => {
      void invalidateClientDocs(queryClient, clientId)
      toast.success(entry ? "Cambios guardados" : kind === "note" ? "Nota guardada" : "Enlace guardado")
      onClose()
    },
    onError: (error) => toast.error(getErrorMessage(error, "No se pudo guardar")),
  })
  const close = () => {
    if (save.isPending || discarding) return
    if (dirty) setDiscarding(true)
    else onClose()
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!save.isPending) save.mutate()
  }

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) close() }}>
        <DialogHeader>
          <DialogTitle>{entry ? (kind === "note" ? "Editar nota" : "Editar enlace") : kind === "note" ? "Nueva nota" : "Nuevo enlace"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {kind === "link" && (
            <Field label="Enlace">
              {(id) => <Input id={id} autoFocus={!entry} required inputMode="url" value={url} maxLength={1900} placeholder="https://…" onChange={(e) => setUrl(e.target.value)} />}
            </Field>
          )}
          <Field label="Título">
            {(id) => <Input id={id} autoFocus={kind === "note" && !entry} required value={title} maxLength={200} placeholder={kind === "note" ? "Tono de voz" : "Guía de estilo"} onChange={(e) => setTitle(e.target.value)} />}
          </Field>
          <TopicField value={topic} onChange={setTopic} topics={topics} />
          <Field label={kind === "note" ? "Texto" : "Para qué sirve (opcional)"} hint={kind === "note" ? "Los enlaces que pegues se podrán pulsar. Las contraseñas van en Accesos." : undefined}>
            {(id) => <Textarea id={id} required={kind === "note"} rows={kind === "note" ? 12 : 3} maxLength={50_000} value={body} className="rounded-md" onChange={(e) => setBody(e.target.value)} />}
          </Field>
          <Buttons onCancel={close} pending={save.isPending} label="Guardar" />
        </form>
      </Dialog>
      <ConfirmDialog
        open={discarding}
        onOpenChange={setDiscarding}
        title="¿Descartar lo escrito?"
        description="Hay cambios sin guardar."
        confirmLabel="Descartar"
        cancelLabel="Seguir editando"
        onConfirm={onClose}
      />
    </>
  )
}

/** Subir un archivo con su tema, o cambiar el tema y la descripción de uno ya subido. */
export function DocFileDialog({ clientId, file, topic: initialTopic, topics, onClose }: {
  clientId: number
  file?: ClientDocument
  topic: string
  topics: string[]
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [topic, setTopic] = useState(file ? file.topic || DEFAULT_TOPIC : initialTopic)
  const [description, setDescription] = useState(file?.description ?? "")
  const [picked, setPicked] = useState<File | null>(null)
  const done = () => {
    void invalidateClientDocs(queryClient, clientId)
    onClose()
  }
  const upload = useFileUpload({
    upload: (chosen, onProgress) =>
      clientsApi.documents.upload(clientId, chosen, description.trim() || undefined, onProgress, topic.trim() || DEFAULT_TOPIC),
    onUploaded: done,
  })
  const save = useMutation({
    mutationFn: () => clientsApi.documents.update(clientId, file!.id, { topic: topic.trim() || DEFAULT_TOPIC, description: description.trim() || null }),
    onSuccess: () => { toast.success("Cambios guardados"); done() },
    onError: (error) => toast.error(getErrorMessage(error, "No se pudo guardar")),
  })
  const pending = upload.isUploading || save.isPending
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (pending) return
    if (file) save.mutate()
    else if (picked) upload.upload(picked)
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose() }}>
      <DialogHeader><DialogTitle>{file ? "Editar archivo" : "Subir archivo"}</DialogTitle></DialogHeader>
      <form onSubmit={submit} className="space-y-4">
        {file ? <p className="break-words text-sm font-medium">{file.name}</p> : (
          <Field label="Archivo" hint="PDF, imágenes, Office, texto, HTML o ZIP, hasta 20 MB.">
            {(id) => <Input id={id} type="file" onChange={(e) => setPicked(e.target.files?.[0] ?? null)} />}
          </Field>
        )}
        <TopicField value={topic} onChange={setTopic} topics={topics} />
        <Field label="Descripción (opcional)">
          {(id) => <Input id={id} value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />}
        </Field>
        {upload.uploading && <UploadProgress state={upload.uploading} />}
        <Buttons onCancel={() => { if (!pending) onClose() }} pending={pending} ready={!!file || !!picked} label={file ? "Guardar" : "Subir"} />
      </form>
    </Dialog>
  )
}
