import type { QueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"
import { searchKeys } from "@/lib/query-keys"
import type { ClientDocument } from "@/lib/types"

/** Nota o enlace de la documentación de un cliente. */
export interface ClientDoc {
  id: number
  client_id: number
  kind: "note" | "link"
  topic: string
  title: string
  body: string | null
  url: string | null
  pinned: boolean
  created_at: string
  updated_at: string
  updated_by_name: string | null
}

export interface ClientDocInput {
  kind: "note" | "link"
  topic: string
  title: string
  body: string | null
  url: string | null
}

export const DEFAULT_TOPIC = "General"
/** Se ofrecen al escribir el tema; cada cliente puede tener los suyos. */
export const SUGGESTED_TOPICS = ["General", "Estrategia", "Contenidos", "Técnico", "Diseño y marca", "Reuniones", "Contratos"]

export const clientDocsApi = {
  list: (clientId: number) => api.get<ClientDoc[]>(`/clients/${clientId}/docs`).then((r) => r.data),
  create: (clientId: number, data: ClientDocInput) =>
    api.post<ClientDoc>(`/clients/${clientId}/docs`, data).then((r) => r.data),
  update: (clientId: number, id: number, data: Partial<Omit<ClientDocInput, "kind">> & { pinned?: boolean }) =>
    api.patch<ClientDoc>(`/clients/${clientId}/docs/${id}`, data).then((r) => r.data),
  delete: (clientId: number, id: number) => api.delete(`/clients/${clientId}/docs/${id}`),
}

export const clientDocKeys = {
  entries: (clientId: number) => ["client-docs", clientId] as const,
  files: (clientId: number) => ["client-documents", clientId] as const,
}

export function invalidateClientDocs(queryClient: QueryClient, clientId: number) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: clientDocKeys.entries(clientId) }),
    queryClient.invalidateQueries({ queryKey: clientDocKeys.files(clientId) }),
    queryClient.invalidateQueries({ queryKey: searchKeys.all() }),
  ])
}

/** Una fila de la documentación: nota, enlace o archivo. */
export type DocItem = {
  /** Vale para `?doc=`: notas y archivos no comparten ids. */
  key: string
  topic: string
  title: string
  text: string | null
  pinned: boolean
} & ({ kind: "note" | "link"; entry: ClientDoc } | { kind: "file"; file: ClientDocument })

export const docKey = (kind: "note" | "link" | "file", id: number) => `${kind === "file" ? "archivo" : "doc"}-${id}`
export const docHref = (clientId: number, kind: "note" | "link" | "file", id: number) =>
  `/clients/${clientId}?tab=documentacion&doc=${docKey(kind, id)}`

export const foldText = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()

export function docItems(entries: ClientDoc[], files: ClientDocument[]): DocItem[] {
  return [
    ...entries.map((entry): DocItem => ({
      key: docKey(entry.kind, entry.id), kind: entry.kind, entry,
      topic: entry.topic, title: entry.title, text: entry.body, pinned: entry.pinned,
    })),
    ...files.map((file): DocItem => ({
      key: docKey("file", file.id), kind: "file", file,
      topic: file.topic || DEFAULT_TOPIC, title: file.name, text: file.description ?? null, pinned: false,
    })),
  ]
}

/** Cada palabra tiene que salir en el título, el texto, el tema o el enlace. */
export function filterDocs(items: DocItem[], query: string): DocItem[] {
  const words = foldText(query).split(/\s+/).filter(Boolean)
  if (!words.length) return items
  return items.filter((item) => {
    const haystack = foldText([item.title, item.text, item.topic, item.kind === "file" ? "" : item.entry.url].filter(Boolean).join(" "))
    return words.every((word) => haystack.includes(word))
  })
}

/**
 * Por temas: General primero y el resto por orden alfabético; dentro, lo fijado
 * primero. «Técnico» y «tecnico» son el mismo tema (manda la primera grafía).
 */
export function groupDocs(items: DocItem[]): { topic: string; items: DocItem[] }[] {
  const groups = new Map<string, { topic: string; items: DocItem[] }>()
  for (const item of items) {
    const id = foldText(item.topic)
    const group = groups.get(id) ?? { topic: item.topic, items: [] }
    group.items.push(item)
    groups.set(id, group)
  }
  const first = foldText(DEFAULT_TOPIC)
  return [...groups.entries()]
    .sort(([a], [b]) => (a === first ? -1 : b === first ? 1 : a.localeCompare(b, "es")))
    .map(([, group]) => ({
      topic: group.topic,
      items: group.items.sort((a, b) =>
        Number(b.pinned) - Number(a.pinned) || a.title.localeCompare(b.title, "es", { sensitivity: "base", numeric: true })),
    }))
}

/** Trocea un texto para que sus enlaces http(s) se puedan pulsar. */
export function linkParts(text: string): { text: string; href?: string }[] {
  const parts: { text: string; href?: string }[] = []
  let last = 0
  for (const match of text.matchAll(/https?:\/\/[^\s<>"«»]+/g)) {
    // La puntuación final es de la frase, no del enlace; un «)» sólo si no abrió dentro.
    let url = match[0].replace(/[.,;:!?'\]]+$/, "")
    while (url.endsWith(")") && url.split(")").length > url.split("(").length) url = url.slice(0, -1).replace(/[.,;:!?']+$/, "")
    if (match.index > last) parts.push({ text: text.slice(last, match.index) })
    parts.push({ text: url, href: url })
    last = match.index + url.length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  return parts
}

/** «www.figma.com/file/x» → «figma.com». */
export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}
