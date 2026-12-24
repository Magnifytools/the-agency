import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/api", () => ({ api: {} }))
import { docHref, docItems, filterDocs, groupDocs, linkHost, linkParts, type ClientDoc } from "./client-docs"

const entry = (id: number, title: string, extra: Partial<ClientDoc> = {}): ClientDoc => ({
  id, client_id: 5, kind: "note", topic: "General", title, body: "texto", url: null, pinned: false,
  created_at: "2026-12-24T10:00:00", updated_at: "2026-12-24T10:00:00", updated_by_name: null, ...extra,
})
const file = (id: number, name: string, topic: string | null = null) => ({
  id, client_id: 5, name, topic, mime_type: "application/pdf", size_bytes: 10, created_at: "2026-12-24T10:00:00",
})

describe("documentación del cliente", () => {
  it("junta notas, enlaces y archivos por tema, General primero y lo fijado arriba", () => {
    const groups = groupDocs(docItems(
      [entry(1, "Zeta", { topic: "Técnico", pinned: true }), entry(2, "Alfa", { topic: "tecnico" }), entry(3, "Colores", { topic: "Diseño" })],
      [file(1, "contrato.pdf"), file(2, "Beta.pdf", "Técnico")],
    ))
    expect(groups.map((g) => [g.topic, g.items.map((i) => i.title)])).toEqual([
      ["General", ["contrato.pdf"]],
      ["Diseño", ["Colores"]],
      ["Técnico", ["Zeta", "Alfa", "Beta.pdf"]],
    ])
  })

  it("filtra sin acentos ni mayúsculas, con todas las palabras", () => {
    const items = docItems([entry(1, "Guía de estilo", { kind: "link", url: "https://figma.com/x", topic: "Diseño" }), entry(2, "Tono", { body: "Sin «solución»" })], [file(1, "x.pdf")])
    expect(filterDocs(items, "GUIA diseno").map((i) => i.title)).toEqual(["Guía de estilo"])
    expect(filterDocs(items, "figma").map((i) => i.title)).toEqual(["Guía de estilo"])
    expect(filterDocs(items, "solucion").map((i) => i.title)).toEqual(["Tono"])
    expect(filterDocs(items, " ")).toHaveLength(3)
  })

  it("una nota y un archivo con el mismo id no se confunden", () => {
    expect(docHref(5, "note", 1)).toBe("/clients/5?tab=documentacion&doc=doc-1")
    expect(docHref(5, "file", 1)).toBe("/clients/5?tab=documentacion&doc=archivo-1")
  })

  it("los enlaces del texto se pueden pulsar, sin llevarse la puntuación", () => {
    expect(linkParts("Ver https://a.com/x, y (https://b.com/y_(z)). Fin")).toEqual([
      { text: "Ver " }, { text: "https://a.com/x", href: "https://a.com/x" }, { text: ", y (" },
      { text: "https://b.com/y_(z)", href: "https://b.com/y_(z)" }, { text: "). Fin" },
    ])
    expect(linkParts("javascript:alert(1)")).toEqual([{ text: "javascript:alert(1)" }])
    expect(linkHost("https://www.figma.com/file/x")).toBe("figma.com")
  })
})
