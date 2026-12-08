// Segundos niveles genéricos bajo un dominio de país: ejemplo.com.es, ejemplo.co.uk.
// Heurística, sin lista de sufijos públicos: basta para las webs de los clientes.
const SECOND_LEVEL = new Set(["com", "co", "org", "net", "gob", "gov", "edu", "ac", "nom"])

/** Etiquetas del host de una web o propiedad de Search Console, sin `www.`. */
export function siteHostParts(value: string | null | undefined): string[] {
  const raw = value?.trim()
  if (!raw) return []
  const host = raw.toLowerCase().startsWith("sc-domain:")
    ? raw.slice("sc-domain:".length)
    : (() => {
        try {
          return new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname
        } catch {
          return null
        }
      })()
  if (!host) return []
  return host.toLowerCase().replace(/\.$/, "").replace(/^www\./, "").split(".").filter(Boolean)
}

/** Cuántas etiquetas del final forman el dominio registrable (2, o 3 con `.com.es`). */
export function registrableLength(parts: string[]): number {
  const secondLevel = parts.length > 2 && SECOND_LEVEL.has(parts[parts.length - 2])
  return Math.min(parts.length, secondLevel ? 3 : 2)
}

/**
 * Dominio registrable de una web o propiedad de Search Console:
 * `sc-domain:fitgeneration.es` → `fitgeneration.es`,
 * `https://www.sage.com/es-es/` → `sage.com`, `tienda.acme.co.uk` → `acme.co.uk`.
 * null si no hay un dominio (vacío, sin punto o una IP).
 */
export function registrableDomain(value: string | null | undefined): string | null {
  const parts = siteHostParts(value)
  if (parts.length < 2 || /^\d+$/.test(parts[parts.length - 1])) return null
  return parts.slice(-registrableLength(parts)).join(".")
}
