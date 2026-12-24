import { useEffect, useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useSearchParams } from "react-router-dom"
import { ChevronDown, ChevronRight, Copy, ExternalLink, FileText, Link2, Pencil, Pin, PinOff, Search, StickyNote, Trash2, Upload } from "lucide-react"
import { toast } from "sonner"
import { DocEntryDialog, DocFileDialog } from "@/components/clients/docs/doc-dialogs"
import { DriveFolder } from "@/components/clients/docs/drive-folder"
import { ActionMenu, type ActionMenuItem } from "@/components/ui/action-menu"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/context/auth-context"
import { clientsApi } from "@/lib/api"
import {
  DEFAULT_TOPIC, SUGGESTED_TOPICS, clientDocKeys, clientDocsApi, docItems, filterDocs, foldText, groupDocs,
  invalidateClientDocs, linkHost, linkParts, type DocItem,
} from "@/lib/client-docs"
import { getAgencyTimezone, parseApiInstant } from "@/lib/dates"
import type { Client } from "@/lib/types"
import { cn, getErrorMessage } from "@/lib/utils"

type Editing = { kind: "note" | "link" | "file"; item?: DocItem; topic: string }

const day = (value: string) =>
  parseApiInstant(value).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: getAgencyTimezone() })

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toLocaleString("es-ES", { maximumFractionDigits: 1 })} MB`
}

/**
 * Documentación del cliente (área Relación): notas, enlaces y archivos por
 * temas, y su carpeta de Drive. `?doc=` abre y señala uno (así llega ⌘K).
 */
export function ClientDocsTab({ client }: { client: Client }) {
  const { hasPermission } = useAuth()
  const canWrite = hasPermission("clients", true)
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()
  const target = searchParams.get("doc")
  const [query, setQuery] = useState("")
  const [topic, setTopic] = useState<string | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [deleting, setDeleting] = useState<DocItem | null>(null)

  const entriesQuery = useQuery({ queryKey: clientDocKeys.entries(client.id), queryFn: () => clientDocsApi.list(client.id) })
  const filesQuery = useQuery({ queryKey: clientDocKeys.files(client.id), queryFn: () => clientsApi.documents.list(client.id) })

  const pin = useMutation({
    mutationFn: ({ id, pinned }: { id: number; pinned: boolean }) => clientDocsApi.update(client.id, id, { pinned }),
    onSuccess: () => void invalidateClientDocs(queryClient, client.id),
    onError: (error) => toast.error(getErrorMessage(error, "No se pudo cambiar")),
  })
  const remove = useMutation({
    mutationFn: (item: DocItem) => item.kind === "file"
      ? clientsApi.documents.delete(client.id, item.file.id)
      : clientDocsApi.delete(client.id, item.entry.id),
    onSuccess: (_, item) => {
      void invalidateClientDocs(queryClient, client.id)
      toast.success(item.kind === "file" ? "Archivo eliminado" : "Eliminado. Puedes deshacerlo con ⌘Z.")
    },
    onError: (error) => toast.error(getErrorMessage(error, "No se pudo eliminar")),
  })

  const items = docItems(entriesQuery.data ?? [], filesQuery.data ?? [])
  const allGroups = groupDocs(items)
  const selected = topic !== null && allGroups.some((group) => foldText(group.topic) === topic) ? topic : null
  const groups = groupDocs(filterDocs(items, query)).filter((group) => selected === null || foldText(group.topic) === selected)
  const topics = [...new Map([...allGroups.map((group) => group.topic), ...SUGGESTED_TOPICS].map((name) => [foldText(name), name] as const).reverse()).values()].reverse()
  const loading = entriesQuery.isLoading || filesQuery.isLoading
  const failed = entriesQuery.isError || filesQuery.isError
  const add = (kind: Editing["kind"]) =>
    setEditing({ kind, topic: allGroups.find((group) => foldText(group.topic) === selected)?.topic ?? DEFAULT_TOPIC })

  return (
    <div className="space-y-4">
      <DriveFolder key={client.id} client={client} canWrite={canWrite} />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input type="search" aria-label="Buscar en la documentación" placeholder="Buscar en la documentación" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
        </div>
        {canWrite && <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => add("note")}><StickyNote className="mr-1.5 h-3.5 w-3.5" />Nota</Button>
          <Button size="sm" variant="outline" onClick={() => add("link")}><Link2 className="mr-1.5 h-3.5 w-3.5" />Enlace</Button>
          <Button size="sm" variant="outline" onClick={() => add("file")}><Upload className="mr-1.5 h-3.5 w-3.5" />Archivo</Button>
        </div>}
      </div>

      {allGroups.length > 1 && (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Temas">
          {[{ id: null as string | null, label: "Todo", count: items.length }, ...allGroups.map((group) => ({ id: foldText(group.topic), label: group.topic, count: group.items.length }))].map((chip) => (
            <button key={chip.id ?? "*"} type="button" aria-pressed={selected === chip.id} onClick={() => setTopic(chip.id)}
              className={cn("rounded-full border px-3 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
                selected === chip.id ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:bg-muted")}>
              {chip.label} <span className="mono">{chip.count}</span>
            </button>
          ))}
        </div>
      )}

      {failed && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-4 text-sm">
          No se pudo cargar toda la documentación.
          <Button size="sm" variant="outline" onClick={() => { void entriesQuery.refetch(); void filesQuery.refetch() }}>Reintentar</Button>
        </div>
      )}
      {loading ? <p role="status" className="text-sm text-muted-foreground">Cargando…</p> : items.length === 0 ? !failed && (
        <div className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
          <FileText className="mx-auto mb-2 h-8 w-8 opacity-40" aria-hidden="true" />
          <p className="font-medium text-foreground">Todavía no hay documentación</p>
          <p className="mx-auto mt-1 max-w-md">Guarda aquí lo que hace falta saber de {client.name}: tono de voz, enlaces a sus documentos, contratos, actas… Luego se encuentra también desde el buscador (⌘K).</p>
        </div>
      ) : groups.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">Nada coincide con «{query}»{selected !== null && " en este tema"}.</p>
      ) : groups.map((group) => (
        <section key={foldText(group.topic)} aria-label={group.topic} className="rounded-lg border border-border">
          <h2 className="border-b border-border bg-muted/30 px-4 py-2 text-sm font-semibold">{group.topic}</h2>
          <ul className="divide-y divide-border">
            {group.items.map((item) => (
              <DocRow key={item.key} item={item} clientId={client.id} canWrite={canWrite} highlighted={item.key === target}
                onEdit={() => setEditing({ kind: item.kind, item, topic: item.topic })}
                onPin={() => { if (item.kind !== "file") pin.mutate({ id: item.entry.id, pinned: !item.pinned }) }}
                onDelete={() => setDeleting(item)} />
            ))}
          </ul>
        </section>
      ))}

      {canWrite && editing && (editing.kind === "file"
        ? <DocFileDialog clientId={client.id} file={editing.item?.kind === "file" ? editing.item.file : undefined} topic={editing.topic} topics={topics} onClose={() => setEditing(null)} />
        : <DocEntryDialog clientId={client.id} kind={editing.kind} entry={editing.item && editing.item.kind !== "file" ? editing.item.entry : undefined} topic={editing.topic} topics={topics} onClose={() => setEditing(null)} />)}
      <ConfirmDialog
        open={canWrite && deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={deleting?.kind === "file" ? "Eliminar archivo" : deleting?.kind === "link" ? "Eliminar enlace" : "Eliminar nota"}
        description={deleting?.kind === "file"
          ? `¿Eliminar «${deleting.title}»? Los archivos no se pueden recuperar.`
          : `¿Eliminar «${deleting?.title ?? ""}»? Se puede deshacer con ⌘Z.`}
        confirmLabel="Eliminar"
        onConfirm={() => { if (deleting) remove.mutate(deleting) }}
      />
    </div>
  )
}

const ICONS = { note: StickyNote, link: Link2, file: FileText }

function LinkedText({ text }: { text: string }) {
  return linkParts(text).map((part, index) => part.href
    ? <a key={index} href={part.href} target="_blank" rel="noopener noreferrer" className="break-all text-brand underline-offset-2 hover:underline">{part.text}</a>
    : part.text)
}

function DocRow({ item, clientId, canWrite, highlighted, onEdit, onPin, onDelete }: {
  item: DocItem
  clientId: number
  canWrite: boolean
  highlighted: boolean
  onEdit: () => void
  onPin: () => void
  onDelete: () => void
}) {
  const rowRef = useRef<HTMLLIElement>(null)
  const [toggled, setToggled] = useState<boolean | null>(null)
  const open = toggled ?? highlighted
  const Icon = ICONS[item.kind]
  useEffect(() => {
    if (highlighted) rowRef.current?.scrollIntoView?.({ block: "center" })
  }, [highlighted])

  const url = item.kind === "file" ? clientsApi.documents.downloadUrl(clientId, item.file.id) : item.entry.url
  const meta = item.kind === "file"
    ? `${size(item.file.size_bytes)} · ${day(item.file.created_at)}`
    : [item.entry.url && linkHost(item.entry.url), item.entry.updated_by_name, day(item.entry.updated_at)].filter(Boolean).join(" · ")
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(item.kind === "link" ? item.entry.url ?? "" : item.text ?? "")
      toast.success("Copiado")
    } catch {
      toast.error("No se pudo copiar")
    }
  }
  const actions: ActionMenuItem[] = [
    ...(item.kind === "file" ? [] : [{ label: item.kind === "link" ? "Copiar enlace" : "Copiar texto", icon: <Copy className="h-4 w-4" />, onSelect: () => void copy() }]),
    ...(canWrite ? [
      { label: "Editar", icon: <Pencil className="h-4 w-4" />, onSelect: onEdit },
      ...(item.kind === "file" ? [] : [{ label: item.pinned ? "Dejar de fijar" : "Fijar arriba", icon: item.pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />, onSelect: onPin }]),
      { label: "Eliminar", icon: <Trash2 className="h-4 w-4" />, onSelect: onDelete, destructive: true },
    ] : []),
  ]
  const titleClass = "min-w-0 break-words rounded text-left text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"

  return (
    <li ref={rowRef} className={cn("flex items-start gap-3 px-4 py-3", highlighted && "bg-brand/10")} aria-current={highlighted || undefined}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-start gap-1.5">
          {item.kind === "note" ? (
            <button type="button" aria-expanded={open} onClick={() => setToggled(!open)} className={cn(titleClass, "inline-flex items-start gap-1")}>
              {item.title}
              {open ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
            </button>
          ) : (
            <a href={url ?? undefined} target="_blank" rel="noopener noreferrer" className={titleClass}>
              {item.title} <ExternalLink className="inline h-3 w-3 text-muted-foreground" aria-hidden="true" />
            </a>
          )}
          {item.pinned && <Pin className="mt-1 h-3 w-3 shrink-0 fill-current text-muted-foreground" aria-label="Fijado" />}
        </div>
        {item.text && (item.kind !== "note" || open
          ? <p className="whitespace-pre-wrap break-words text-sm text-foreground/90"><LinkedText text={item.text} /></p>
          : <p className="line-clamp-1 break-words text-sm text-muted-foreground">{item.text}</p>)}
        <p className="text-xs text-muted-foreground">{meta}</p>
      </div>
      {actions.length > 0 && <ActionMenu label={`Acciones de ${item.title}`} items={actions} />}
    </li>
  )
}
