import { registrableDomain } from "@/lib/domains"
import type { EngineClientOption } from "@/lib/types"

// Engine (antes Anvil) es la plataforma de ingeniería de contenidos que ocupa
// engine.magnifytools.com; no es The Engine, la app retirada el 28 nov 2026.
// Con el cliente enlazado (Ajustes → «Cliente en Engine») se abre su ficha
// (`engine_url`, lo da Engine al enlazar). Sin enlace, `?domain=` con el dominio
// registrable: Engine abre el cliente cuya web es ese dominio (o la portada).
export const ENGINE_URL = "https://engine.magnifytools.com/"

interface ClientSites {
  gsc_url?: string | null
  website?: string | null
  engine_client_id?: string | null
  engine_url?: string | null
}

/** Dominio registrable del cliente: el de su propiedad de Search Console o, sin ella, el de su web. */
export function clientDomain(client: ClientSites): string | null {
  return registrableDomain(client.gsc_url) ?? registrableDomain(client.website)
}

/** «Abrir en Engine»: la ficha del cliente enlazado o, sin enlace, la búsqueda por dominio. */
export function engineHref(client: ClientSites): string {
  if (client.engine_client_id && client.engine_url && /^https?:\/\//i.test(client.engine_url)) return client.engine_url
  const domain = clientDomain(client)
  if (!domain) return ENGINE_URL
  const url = new URL(ENGINE_URL)
  url.searchParams.set("domain", domain)
  return url.toString()
}

/**
 * Cliente de Engine que casa con la web del cliente (mismo dominio registrable).
 * Engine manda en `domains` hosts sin `www.` (`blog.x.com`), no el dominio
 * registrable: se comparan los dos lados con `registrableDomain`.
 * Sólo entre los libres o ya enlazados a este cliente; si casan varios, ninguno.
 */
export function suggestEngineClient(
  client: ClientSites & { id: number },
  options: EngineClientOption[],
): EngineClientOption | null {
  const own = [registrableDomain(client.gsc_url), registrableDomain(client.website)].filter((d): d is string => !!d)
  if (own.length === 0) return null
  const matches = options.filter((option) =>
    (option.agency_client_id == null || option.agency_client_id === client.id) &&
    option.domains.some((domain) => {
      const registrable = registrableDomain(domain)
      return registrable != null && own.includes(registrable)
    }),
  )
  return matches.length === 1 ? matches[0] : null
}

const NUMBER = new Intl.NumberFormat("es-ES")

/** Cifra de Engine: null es "sin dato" (—), nunca cero. */
export function engineNumber(value: number | null | undefined): string {
  return value == null ? "—" : NUMBER.format(value)
}
