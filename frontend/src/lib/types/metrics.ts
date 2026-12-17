// Pestaña Métricas (estilo Site Kit): `backend/services/client_metrics.py`.
import type { ReportProfile } from "./client"

export type MetricsPreset = "7d" | "28d" | "90d" | "last_month" | "custom"

export interface MetricsRange {
  start: string
  end: string
  days: number
}

export interface MetricsPeriod {
  preset: MetricsPreset
  natural_month: boolean
  current: MetricsRange
  previous: MetricsRange
  year_ago: MetricsRange
}

export interface KeyMetric {
  key: string
  label: string
  source: "search" | "analytics" | "leads" | "brand" | "business"
  unit: "number" | "percent" | "position"
  lower_is_better: boolean
  value: number | null
  previous: number | null
  year_ago: number | null
  change: number | null
  year_change: number | null
  change_kind: "pct" | "points"
}

export interface MetricsTopRow {
  key: string
  label: string
  clicks: number
  impressions: number
  position: number | null
  previous_clicks: number | null
  clicks_change_pct: number | null
}

export interface MetricsSearchTotals {
  clicks: number
  impressions: number
  ctr: number | null
  position: number | null
}

export type MetricsSourceStatus = "no_property" | "not_synced" | "ok"

export interface MetricsSearchBlock {
  status: MetricsSourceStatus
  site_url?: string
  error_code?: string | null
  last_data_date?: string | null
  complete?: boolean
  current?: MetricsSearchTotals
  previous?: MetricsSearchTotals | null
  year_ago?: MetricsSearchTotals | null
  series?: { date: string; clicks: number; impressions: number }[]
  detail?: {
    available: boolean
    previous_available?: boolean
    queries: MetricsTopRow[]
    pages: MetricsTopRow[]
    brand: {
      brand_clicks: number
      generic_clicks: number
      identified_clicks: number
      hidden_clicks: number
    } | null
  }
}

export interface MetricsAnalyticsTotals {
  sessions: number
  key_events: number
  ai_sessions: number
  conversion_rate: number | null
}

export interface MetricsAnalyticsBlock {
  status: MetricsSourceStatus
  property_id?: string
  error_code?: string | null
  last_data_date?: string | null
  complete?: boolean
  current?: MetricsAnalyticsTotals
  previous?: MetricsAnalyticsTotals | null
  year_ago?: MetricsAnalyticsTotals | null
  series?: { date: string; sessions: number; key_events: number }[]
  leads?: {
    current: number
    previous: number | null
    year_ago: number | null
    last_data_date: string | null
    landings: { landing_page: string; leads: number }[]
  } | null
}

export interface ClientMetricsSummary {
  client_id: number
  profile: ReportProfile | null
  period: MetricsPeriod
  key_metrics: KeyMetric[]
  search: MetricsSearchBlock
  analytics: MetricsAnalyticsBlock
  business_profile: MetricsBusinessBlock | null
}

export interface BusinessTotals {
  impressions: number
  impressions_search: number
  impressions_maps: number
  impressions_mobile: number
  calls: number
  directions: number
  website_clicks: number
  conversations: number
  bookings: number
  food_orders: number
  food_menu_clicks: number
  actions: number
}

export interface BusinessLocationMeta {
  location_name: string
  title: string | null
  address: string | null
  error_code: string | null
}

export interface BusinessKeywordRow {
  keyword: string
  impressions: number | null
  /** Google sólo dice «menos de N» cuando la cifra es pequeña. */
  threshold: number | null
  previous: number | null
}

/** Ficha de Google Business (`services/gbp_metrics.py`). */
export type MetricsBusinessBlock =
  | { status: "not_linked" }
  | { status: "not_synced"; locations: BusinessLocationMeta[] }
  | {
      status: "ok"
      locations: BusinessLocationMeta[]
      pending_locations: number
      last_data_date: string | null
      complete: boolean
      current: BusinessTotals
      previous: BusinessTotals | null
      year_ago: BusinessTotals | null
      series: { date: string; impressions: number; actions: number; calls: number; directions: number; website_clicks: number }[]
      by_location: { location_name: string; title: string | null; impressions: number; actions: number }[]
      keywords: { month: string; total: number; rows: BusinessKeywordRow[]; has_previous: boolean } | null
    }

export interface ClientMetricsLive {
  status: "ok"
  property_id: string
  period: MetricsPeriod
  channels: {
    channel: string
    sessions: number
    key_events: number
    engagement_rate: number | null
    previous_sessions: number
    sessions_change_pct: number | null
  }[]
  landings: { landing_page: string; sessions: number; key_events: number }[]
  organic: { sessions: number; key_events: number } | null
  ecommerce: {
    purchases: number
    revenue: number
    previous_purchases: number
    previous_revenue: number
    purchases_change_pct: number | null
    revenue_change_pct: number | null
  } | null
}

export type PageSpeedCategory = "FAST" | "AVERAGE" | "SLOW" | null

export interface PageSpeedResult {
  status: "ok"
  url: string
  strategy: "mobile" | "desktop"
  score: number | null
  lab: Partial<Record<"lcp_ms" | "cls" | "tbt_ms" | "fcp_ms" | "speed_index_ms", number>>
  field: {
    overall: PageSpeedCategory
    scope: "page" | "origin"
    metrics: Partial<Record<"lcp_ms" | "inp_ms" | "cls" | "fcp_ms", { value: number; category: PageSpeedCategory }>>
  } | null
  fetched_at: string | null
  cached: boolean
}

export interface MetricsQuery {
  preset: MetricsPreset
  start?: string
  end?: string
}
