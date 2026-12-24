import { useState, type FormEvent } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { ExternalLink, FolderOpen } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { clientsApi } from "@/lib/api"
import { invalidateClientChange } from "@/lib/query-keys"
import type { Client } from "@/lib/types"
import { getErrorMessage } from "@/lib/utils"

/** La carpeta de Drive del cliente: abrirla, ponerla o cambiarla. */
export function DriveFolder({ client, canWrite }: { client: Client; canWrite: boolean }) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (drive_url: string | null) => clientsApi.update(client.id, { drive_url }),
    onSuccess: (_, drive_url) => {
      void invalidateClientChange(queryClient, [client.id])
      setDraft(null)
      toast.success(drive_url ? "Carpeta de Drive guardada" : "Carpeta de Drive quitada")
    },
    onError: (error) => toast.error(getErrorMessage(error, "No se pudo guardar la carpeta")),
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!save.isPending) save.mutate(draft?.trim() || null)
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border p-3">
      <FolderOpen className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <p className="text-sm font-medium">Carpeta de Drive</p>
      {draft !== null ? (
        <form onSubmit={submit} className="flex w-full min-w-0 flex-wrap gap-2 sm:w-auto sm:flex-1 sm:flex-nowrap">
          <Input aria-label="Enlace de la carpeta de Drive" autoFocus value={draft} maxLength={500} placeholder="https://drive.google.com/drive/folders/…"
            onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setDraft(null) }} />
          <Button type="submit" size="sm" disabled={save.isPending || draft.trim() === (client.drive_url ?? "")}>
            {draft.trim() || !client.drive_url ? "Guardar" : "Quitar"}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>Cancelar</Button>
        </form>
      ) : client.drive_url ? (
        <div className="ml-auto flex items-center gap-2">
          {canWrite && <Button size="sm" variant="ghost" onClick={() => setDraft(client.drive_url ?? "")}>Cambiar</Button>}
          <a href={client.drive_url} target="_blank" rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
            Abrir en Drive<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">Sin enlazar todavía.</p>
          {canWrite && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setDraft("")}>Añadir enlace</Button>}
        </>
      )}
    </div>
  )
}
