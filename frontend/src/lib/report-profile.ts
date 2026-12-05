import type { ReportProfile } from "@/lib/types"

/** Tipos de informe en el orden en que se enseñan. */
export const REPORT_PROFILES: { value: ReportProfile; label: string; description: string }[] = [
  {
    value: "local",
    label: "Local",
    description: "Negocio con ficha de Google: búsquedas de la zona, llamadas y cómo llegar.",
  },
  {
    value: "leads",
    label: "Captación de leads",
    description: "Servicios o B2B: formularios y contactos por página de entrada.",
  },
  {
    value: "ecommerce",
    label: "Ecommerce",
    description: "Tienda online: compras e ingresos de GA4.",
  },
  {
    value: "content",
    label: "Contenidos / medio",
    description: "Web de contenidos: visitas, páginas que crecen y páginas que caen.",
  },
]

export function reportProfileLabel(value: ReportProfile | null | undefined): string {
  return REPORT_PROFILES.find((p) => p.value === value)?.label ?? "Sin definir"
}
