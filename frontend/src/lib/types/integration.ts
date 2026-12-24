// --- Weekly Digests ---

export type DigestStatus = "draft" | "reviewed" | "sent"
export type DigestTone = "formal" | "cercano" | "equipo"

export interface DigestItem {
  title: string
  description: string
  source_keys?: string[]
}

export interface DigestSections {
  done: DigestItem[]
  need: DigestItem[]
  next: DigestItem[]
  metrics?: DigestItem[]
}

export interface DigestContent {
  greeting: string
  date: string
  sections: DigestSections
  closing: string
  /** Bloque de Search Console en el resumen mensual. Ausente = incluido. */
  include_seo?: boolean
  /** Bloque de GA4 (visitas, conversiones, IA) en el resumen mensual. Ausente = incluido. */
  include_ga4?: boolean
  /** Bloque «SEO (Engine)» en el resumen semanal. Ausente = incluido. */
  include_engine?: boolean
  /** Indicadores clave según el tipo de informe (resumen mensual). Ausente = incluido. */
  include_kpis?: boolean
}

/** Indicadores clave del tipo de informe de un resumen mensual (`digest_kpis`). */
export interface DigestKpis {
  status: "ok"
  profile: "local" | "leads" | "ecommerce" | "content"
  month: { start: string; end: string }
  previous: { start: string; end: string }
  year_ago: { start: string; end: string }
  complete: boolean
  metrics: {
    key: string
    label: string
    unit: "number" | "percent" | "position"
    lower_is_better: boolean
    value: number | null
    previous: number | null
    year_ago: number | null
    change: number | null
    year_change: number | null
  }[]
}

export interface Ga4Totals {
  start: string
  end: string
  days: number
  sessions: number
  key_events: number
  ai_sessions: number
  ai_key_events: number
}

export interface Ga4Changes {
  sessions_pct: number | null
  key_events_pct: number | null
  ai_sessions_pct: number | null
}

/** raw_context.ga4 de un resumen mensual. */
export interface DigestGa4 {
  status: "ok" | "no_property" | "not_synced" | "incomplete" | "no_data"
  property_id?: string
  error_code?: string | null
  last_data_date?: string | null
  month?: Ga4Totals
  previous?: Ga4Totals | null
  vs_previous?: Ga4Changes | null
}

export interface DigestSeoPeriod {
  start: string
  end: string
  days: number
  clicks: number
  impressions: number
  ctr: number | null
  position: number | null
}

export interface DigestSeoChanges {
  clicks_pct: number | null
  impressions_pct: number | null
  ctr_delta: number | null
  position_delta: number | null
}

/** Una búsqueda o página del top del mes (foto de `digest_seo_details`). */
export interface DigestSeoDetailRow {
  key: string
  /** Sólo páginas: ruta legible. */
  label?: string
  clicks: number
  impressions: number
  position: number | null
  clicks_pct: number | null
  position_delta: number | null
  is_new: boolean
}

export interface DigestSeoOpportunity {
  key: string
  clicks: number
  impressions: number
  position: number
}

export interface DigestSeoBrandSplit {
  brand: number
  non_brand: number
  unclassified: number
}

/** Foto del mes que se pinta con código bajo los totales (nunca va a la IA). */
export interface DigestSeoDetail {
  status: "ok"
  site_url: string
  month: { start: string; end: string }
  previous: { start: string; end: string } | null
  queries: DigestSeoDetailRow[]
  pages: DigestSeoDetailRow[]
  opportunities: DigestSeoOpportunity[]
  brand: (DigestSeoBrandSplit & { previous: DigestSeoBrandSplit | null; non_brand_pct: number | null; brand_pct: number | null }) | null
}

export type DigestSeo =
  | { status: "ok"; site_url: string; month: DigestSeoPeriod; previous: DigestSeoPeriod | null; year_ago: DigestSeoPeriod | null; vs_previous: DigestSeoChanges | null; vs_year_ago: DigestSeoChanges | null; detail?: DigestSeoDetail }
  | { status: "no_property" | "not_connected" | "not_synced" | "reconnect_required" | "incomplete" | "no_data"; site_url?: string; last_data_date?: string | null; error_code?: string | null }

export interface Digest {
  id: number
  client_id: number
  client_name: string | null
  period_start: string
  period_end: string
  /** Por su periodo; null si es a medida. */
  cadence?: "weekly" | "monthly" | null
  status: DigestStatus
  can_delete?: boolean | null
  tone: DigestTone
  content: DigestContent | null
  raw_context: Record<string, unknown> | null
  generated_at: string | null
  edited_at: string | null
  created_by: number
  creator_name: string | null
  created_at: string
  updated_at: string
  /** Sólo en el listado: entrega externa confirmada (la única que cuenta). */
  delivered_at?: string | null
  delivered_by_name?: string | null
  /** Sólo en GET /digests/{id}: indicadores clave del tipo de informe (no van a la IA). */
  kpis?: DigestKpis | null
}

export interface DigestGenerateRequest {
  generation_key: string
  client_id: number
  period_start?: string | null
  period_end?: string | null
  tone?: DigestTone
}

export interface DigestUpdateRequest {
  content?: DigestContent | null
  tone?: DigestTone | null
  generation_key?: string
}

export interface DigestRenderResponse {
  format: "slack" | "email" | "discord"
  rendered: string
}

// --- CRM Leads ---

export type LeadStatus = "new" | "contacted" | "discovery" | "proposal" | "negotiation" | "won" | "lost"
export type LeadSource = "website" | "referral" | "linkedin" | "conference" | "cold_outreach" | "other"
export type LeadActivityType = "note" | "email_sent" | "email_received" | "call" | "meeting" | "proposal_sent" | "status_change" | "followup_set"

export interface Lead {
  id: number
  company_name: string
  contact_name: string | null
  email: string | null
  phone: string | null
  website: string | null
  linkedin_url: string | null
  status: LeadStatus
  source: LeadSource
  assigned_to: number | null
  assigned_user_name: string | null
  estimated_value: number | null
  service_interest: string | null
  currency: string
  notes: string | null
  industry: string | null
  company_size: string | null
  current_website_traffic: string | null
  next_followup_date: string | null
  next_followup_notes: string | null
  last_contacted_at: string | null
  converted_client_id: number | null
  converted_at: string | null
  lost_reason: string | null
  estimated_close_date: string | null
  probability: number | null
  created_at: string
  updated_at: string
}

export interface LeadCreate {
  company_name: string
  contact_name?: string | null
  email?: string | null
  phone?: string | null
  website?: string | null
  linkedin_url?: string | null
  status?: LeadStatus
  source?: LeadSource
  assigned_to?: number | null
  estimated_value?: number | null
  service_interest?: string | null
  currency?: string
  notes?: string | null
  industry?: string | null
  company_size?: string | null
  current_website_traffic?: string | null
  next_followup_date?: string | null
  next_followup_notes?: string | null
}

export interface LeadActivity {
  id: number
  lead_id: number
  user_id: number
  user_name: string | null
  activity_type: LeadActivityType
  title: string
  description: string | null
  created_at: string
}

export interface LeadDetail extends Lead {
  activities: LeadActivity[]
}

export interface PipelineStageSummary {
  status: LeadStatus
  count: number
  total_value: number
}

export interface PipelineSummary {
  stages: PipelineStageSummary[]
  total_leads: number
  total_value: number
  weighted_value: number
}

export interface LeadReminder {
  id: number
  company_name: string
  contact_name: string | null
  next_followup_date: string | null
  next_followup_notes: string | null
  status: LeadStatus
  assigned_user_name: string | null
  days_until_followup: number
}

export interface LeadFunnelStage {
  status: LeadStatus
  label: string
  /** Leads que llegaron a esta etapa o a una posterior. */
  reached: number
  /** De ellos, los que pasaron a la siguiente. */
  moved_on: number
  conversion_pct: number | null
  /** Media de días en la etapa de los que salieron de ella. */
  avg_days: number | null
}

export interface LeadFunnel {
  days: number
  total: number
  stages: LeadFunnelStage[]
  won: number
  lost: number
  win_rate_pct: number | null
}

// --- Holded Integration ---

export interface HoldedSyncLog {
  id: number
  sync_type: string
  status: string
  records_synced: number
  error_message: string | null
  started_at: string
  completed_at: string | null
}

export interface HoldedSyncStatus {
  contacts: HoldedSyncLog | null
  invoices: HoldedSyncLog | null
  expenses: HoldedSyncLog | null
}

export interface HoldedSyncResult {
  sync_type: string
  status: string
  records_synced: number
  error_message: string | null
}

export interface HoldedInvoice {
  id: number
  holded_id: string
  client_id: number | null
  contact_name: string | null
  invoice_number: string | null
  date: string | null
  due_date: string | null
  total: number
  subtotal: number
  tax: number
  status: string | null
  currency: string
  synced_at: string | null
}

export interface HoldedExpense {
  id: number
  holded_id: string
  description: string | null
  date: string | null
  total: number
  subtotal: number
  tax: number
  category: string | null
  supplier: string | null
  status: string | null
  synced_at: string | null
}

export interface HoldedMonthlyFinancials {
  month: string
  income: number
  expenses: number
  profit: number
}

export interface HoldedDashboard {
  income_this_month: number
  expenses_this_month: number
  profit_this_month: number
  income_ytd: number
  expenses_ytd: number
  profit_ytd: number
  pending_invoices: HoldedInvoice[]
  monthly_data: HoldedMonthlyFinancials[]
}

export interface HoldedConfig {
  api_key_configured: boolean
  last_sync_contacts: HoldedSyncLog | null
  last_sync_invoices: HoldedSyncLog | null
  last_sync_expenses: HoldedSyncLog | null
}

export interface HoldedTestConnection {
  success: boolean
  message: string
}

// --- Daily Updates ---

export type DailyUpdateStatus = "draft" | "sent"

export interface ParsedTask {
  description: string
  details: string
  fact_keys?: string[]
}

export interface ParsedProject {
  name: string
  client: string
  tasks: ParsedTask[]
}

export interface ParsedDailyData {
  projects: ParsedProject[]
  general: ParsedTask[]
  tomorrow: string[]
}

export interface DailyUpdate {
  id: number
  user_id: number
  user_name: string | null
  date: string
  raw_text: string
  revision: number
  source_facts: DailyFact[]
  parsed_data: ParsedDailyData | null
  status: DailyUpdateStatus
  discord_sent_at: string | null
  created_at: string
  updated_at: string
}

export interface DailySubmitRequest {
  raw_text: string
  date?: string
  source_fact_keys?: string[]
}

export interface DailyFact {
  key: string
  kind: "task_completed" | "time_logged" | "task_advanced" | "task_waiting" | "next_step"
  task_id: number | null
  title: string
  client_id?: number | null
  client_name?: string | null
  project_id?: number | null
  project_name?: string | null
  minutes: number | null
  href: string | null
  detail: string | null
}

export interface DailyPrefill {
  date: string
  text: string
  completed_count: number
  worked_on_count: number
  total_minutes: number
  facts: DailyFact[]
}

export interface DeliveryReceipt {
  delivery_id: string
  status: "pending" | "sending" | "sent" | "failed" | "uncertain" | "cancelled" | "expired"
  success: boolean
  message: string
  source_kind: "daily" | "digest" | "communication"
  source_id: number
  source_version: string
  source_changed: boolean
  content: string
  created_at: string
  sent_at: string | null
  error_code: string | null
  steps: { label: string; kind: string; status: string; message_id?: string; channel_id?: string; error?: string }[]
  can_retry: boolean
  can_resend: boolean
  can_cancel: boolean
  worker_enabled: boolean
  title?: string | null
  scope?: "mine" | "team" | null
  period_start?: string | null
  period_end?: string | null
  destination_label?: string | null
}

export type DailyDiscordResponse = DeliveryReceipt

// --- Discord Integration ---

export interface DiscordPreview {
  summary: string
  date: string
  revision: string
}

export interface DiscordSettings {
  id: number
  webhook_configured: boolean
  bot_token_configured: boolean
  auto_daily_summary: boolean
  summary_time: string
  include_ai_note: boolean
  last_sent_at: string | null
}

export interface DiscordTestResponse {
  success: boolean
  message: string
}

export interface DiscordSendResponse {
  success: boolean
  message: string
  date?: string
}

export type JobRuntimeState = "running" | "stale" | "failed" | "paused" | "never" | "success"

export interface JobRuntimeStatus {
  key: string
  label: string
  description: string | null
  state: JobRuntimeState
  last_success_at: string | null
  started_at: string | null
  last_failure_at: string | null
  failure_summary: string | null
  paused_reason: string | null
}

export interface JobRuntimeResponse {
  jobs: JobRuntimeStatus[]
}

// --- Inbox Quick Capture ---

export type InboxNoteStatus = "pending" | "classified" | "processed" | "dismissed"
export type InboxClassificationErrorCode = "provider_unavailable" | "invalid_response" | "execution_failed" | "context_unavailable"
export type InboxCaptureSource = "dashboard" | "quick_capture" | "chrome_extension"

export interface AISuggestion {
  suggested_project: { id: number | null; name: string; confidence: number } | null
  suggested_client: { id: number | null; name: string; confidence: number } | null
  suggested_action: "create_task" | "add_communication" | "link_to_project"
  suggested_title: string
  suggested_priority: "low" | "medium" | "high" | "urgent"
  reasoning: string
}

export interface InboxAttachment {
  id: number
  name: string
  mime_type: string
  size_bytes: number
}

export interface InboxNote {
  id: number
  user_id: number
  raw_text: string
  source: string
  status: InboxNoteStatus
  project_id: number | null
  client_id: number | null
  project_name: string | null
  client_name: string | null
  resolved_as: string | null
  resolved_entity_id: number | null
  ai_suggestion: AISuggestion | null
  classification_error_code: InboxClassificationErrorCode | null
  classification_next_attempt_at: string | null
  link_url: string | null
  attachments: InboxAttachment[]
  created_at: string
  updated_at: string
}

export interface InboxNoteCreate {
  raw_text: string
  source?: InboxCaptureSource
  project_id?: number | null
  client_id?: number | null
  link_url?: string | null
}

export interface InboxNoteUpdate {
  raw_text?: string
  project_id?: number | null
  client_id?: number | null
  link_url?: string | null
}
