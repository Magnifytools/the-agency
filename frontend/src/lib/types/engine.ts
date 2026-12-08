// Engine v1 (engine.magnifytools.com): enlace del cliente y foto del resumen.
// Contrato en docs/integracion-engine-v1.md. Un dato que Engine no tiene llega
// como null (nunca un cero inventado); un bloque ausente es una función que
// Engine todavía no tiene.

export interface EngineClientOption {
  engine_client_id: string
  slug: string
  name: string
  domains: string[]
  agency_client_id: number | null
  engine_url: string | null
}

export interface EngineSummary {
  engine_client_id: string
  generated_at: string
  period: { days: number; start: string; end: string }
  data_freshness?: {
    last_maintenance_at: string | null
    last_maintenance_status: string | null
    last_crawl_at: string | null
  } | null
  inventory?: {
    urls_total: number | null
    published: number | null
    new_in_period: number | null
    missing_from_sitemap: number | null
  } | null
  content?: {
    briefings_in_progress: number | null
    briefings_delivered_in_period: number | null
    published_in_period: number | null
  } | null
  curation?: { pending_total: number | null; by_category: Record<string, number | null> | null } | null
  decay?: { open_high: number | null; open_total: number | null } | null
  search?: {
    clicks: number | null
    impressions: number | null
    avg_position: number | null
    window_days: number | null
    source: string | null
    start?: string | null
    end?: string | null
    urls_measured?: number | null
  } | null
  ai_visibility?: {
    last_run_at: string | null
    queries: number | null
    aio_present: number | null
    aio_cited: number | null
    aio_mentioned: number | null
    organic_top10: number | null
  } | null
  links: Record<string, string>
  /** Bloques que Engine no pudo leer (van a null): "sin datos (no disponible)", nunca cero. */
  unavailable?: string[]
}

export interface EngineAlertView {
  id: string
  type: string
  severity: string
  title: string
  detail: string | null
  url: string | null
  engine_url: string | null
  detected_at: string
}

export interface ClientEngineView {
  /** false: faltan ENGINE_INTEGRATION_URL / ENGINE_INTEGRATION_KEY en el servidor. */
  configured: boolean
  linked: boolean
  engine_client_id: string | null
  engine_url: string | null
  snapshot: {
    fetched_at: string
    open_alerts: number
    /** Fuentes de alertas que Engine no pudo leer en la última pasada (sus alertas no se cierran). */
    alert_sources_unavailable?: string[]
    summary: EngineSummary
    alerts: EngineAlertView[]
  } | null
}

/** raw_context.engine de un resumen semanal (cifras agregadas, lo pinta el código). */
export interface DigestEngine {
  status: "ok"
  fetched_at: string
  period_days: number | null
  published_in_period: number | null
  new_urls: number | null
  curation_pending: number | null
  open_alerts: number | null
  ai_visibility: { queries: number | null; aio_present: number | null; aio_cited: number | null; aio_mentioned: number | null } | null
}
