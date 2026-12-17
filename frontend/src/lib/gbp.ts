import type { BusinessTotals, GbpDisconnectResult } from "@/lib/types"
import { registrableDomain } from "@/lib/domains"

/** Motivo legible de un fallo al importar una ficha de Google Business. */
export function gbpErrorLabel(code: string | null | undefined): string | null {
  switch (code) {
    case null:
    case undefined:
      return null
    case "no_access":
      return "Ninguna cuenta conectada gestiona esta ficha (o Google le ha quitado el acceso)."
    case "api_disabled":
      return "La API de Google Business no está activada en el proyecto de Google Cloud."
    case "not_found":
      return "Google no encuentra la ficha (¿se ha borrado o fusionado?)."
    case "rate_limited":
      return "Google ha limitado las peticiones. Se reintentará en la próxima pasada."
    default:
      return "Google Business no respondió. Se reintentará en la próxima pasada."
  }
}

/** Mensaje tras desconectar una cuenta de Google Business. */
export function gbpDisconnectMessage(result: GbpDisconnectResult): string {
  const data = result.purged ? "Se han borrado las cifras importadas de sus fichas." : "Las cifras importadas se conservan."
  if (result.revoke_skipped === "shared_with_search_console") {
    return `Cuenta desconectada y token borrado. No se ha revocado en Google porque esa cuenta sigue conectada a Search Console. ${data}`
  }
  return result.google_revoked
    ? `Cuenta desconectada y acceso revocado en Google. ${data}`
    : `Cuenta desconectada y token borrado, pero Google no confirmó la revocación: retira el acceso en myaccount.google.com/permissions. ${data}`
}

/** Fichas cuya web es del mismo dominio registrable que el cliente (para sugerirlas). */
export function matchesClientDomain(
  client: { gsc_url?: string | null; website?: string | null },
  locationWebsite: string | null,
): boolean {
  const own = [registrableDomain(client.gsc_url), registrableDomain(client.website)].filter(Boolean)
  const theirs = registrableDomain(locationWebsite)
  return theirs != null && own.includes(theirs)
}

/** Las cifras que se enseñan de la ficha, en orden (las acciones primero). */
export const BUSINESS_FIGURES: { key: keyof BusinessTotals; label: string }[] = [
  { key: "calls", label: "Llamadas" },
  { key: "directions", label: "Cómo llegar" },
  { key: "website_clicks", label: "Clics a la web" },
  { key: "impressions", label: "Vistas de la ficha" },
  { key: "impressions_maps", label: "Vistas en Maps" },
  { key: "impressions_search", label: "Vistas en la Búsqueda" },
]

/** Cifras que sólo se enseñan si el negocio las usa (mensajes, reservas, pedidos, menú). */
export const BUSINESS_OPTIONAL: { key: keyof BusinessTotals; label: string }[] = [
  { key: "conversations", label: "Mensajes" },
  { key: "bookings", label: "Reservas" },
  { key: "food_orders", label: "Pedidos de comida" },
  { key: "food_menu_clicks", label: "Clics al menú" },
]
