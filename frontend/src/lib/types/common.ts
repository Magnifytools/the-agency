// --- Common / Shared types ---

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

export type UserRole = "admin" | "member"
export type ContractType = "monthly" | "one_time"
export type ClientStatus = "active" | "paused" | "finished"
export type TaskStatus = "backlog" | "pending" | "in_progress" | "waiting" | "in_review" | "advanced" | "completed"
export type TaskPriority = "urgent" | "high" | "medium" | "low"
export type ProjectStatus = "planning" | "active" | "on_hold" | "completed" | "cancelled"
export type PhaseStatus = "pending" | "in_progress" | "completed"

export interface UserPermission {
  module: string
  can_read: boolean
  can_write: boolean
}

/** Qué clientes (null = todos) y qué funciones puede usar una persona. */
export interface UserAccess {
  client_ids: number[] | null
  permissions: UserPermission[]
}

export interface DeactivationImpact {
  open_tasks: number
  portfolio_projects: number
}

export interface User {
  id: number
  email: string
  full_name: string
  role: UserRole
  hourly_rate: number | null
  cost_per_hour?: number | null
  available_hours_month?: number | null
  is_active: boolean
  permissions: UserPermission[]
  /** Sólo entra en unos clientes: ve su propia vista, no la app del equipo. */
  client_limited?: boolean
  /** Sus clientes (sólo lo recibe un admin, en Equipo). */
  limited_client_ids?: number[] | null
  preferences?: {
    shortcuts?: Record<string, string>
    notifications_email?: boolean
    notifications_discord?: boolean
    /** Última novedad de la app que ya vio (`lib/app-news.ts`). */
    news_seen?: string
    /** Clientes fijados arriba en el panel de Clientes (sólo para esta persona). */
    clients_pinned?: number[]
  } | null
  region?: string | null
  locality?: string | null
  short_name?: string | null
  birthday?: string | null
  job_title?: string | null
  morning_reminder_time?: string | null
  evening_reminder_time?: string | null
  onboarding_completed?: boolean
}

export interface UserCreate {
  email: string
  password: string
  full_name: string
  role: UserRole
  hourly_rate?: number | null
  client_ids?: number[]
  permissions?: UserPermission[]
}

export interface TokenResponse {
  access_token: string
  token_type: string
}

export interface DashboardOverview {
  active_clients: number | null
  pending_tasks: number | null
  in_progress_tasks: number | null
  hours_this_month: number | null
  availability: {
    clients: boolean
    tasks: boolean
    timesheet: boolean
  }
  hours_scope: "mine" | "team" | "unavailable"
}

export interface DashboardFinancialOverview {
  total_budget: number | null
  total_cost: number | null
  margin: number | null
  margin_percent: number | null
}

/** Estado de rentabilidad. `no_data` = sin tarifa configurada, no se puede
 *  calcular margen. Es distinto de "margen apretado" (`at_risk`). */
export type ProfitabilityStatus =
  | "profitable"
  | "at_risk"
  | "unprofitable"
  | "no_data"

export interface ClientProfitability {
  client_id: number
  client_name: string
  budget: number
  cost: number
  margin: number
  margin_percent: number
  estimated_minutes: number
  actual_minutes: number
  variance_minutes: number
  status: ProfitabilityStatus
}

export interface ProfitabilityResponse {
  clients: ClientProfitability[]
}

export interface TeamMemberSummary {
  user_id: number
  full_name: string
  hourly_rate?: number | null
  hours_this_month: number
  cost?: number
  task_count: number
  clients_touched: number
}

export interface CapacityMember {
  user_id: number
  full_name: string
  weekly_hours: number
  assigned_minutes: number
  task_count: number
  load_percent: number | null
  status: "available" | "busy" | "overloaded" | "no_capacity"
}

export interface CapacityTask {
  task_id: number
  title: string
  status: string
  priority: string
  estimated_minutes: number
  due_date: string | null
  client_id: number | null
  client_name: string | null
  project_id: number | null
  project_name: string | null
}

export interface CapacityClientGroup {
  client_id: number | null
  client_name: string
  tasks: CapacityTask[]
  total_minutes: number
}

export interface CapacityMemberDetail extends CapacityMember {
  clients: CapacityClientGroup[]
}

export interface NotificationItem {
  id: number
  user_id: number
  type: string
  title: string
  message: string | null
  is_read: boolean
  link_url: string | null
  entity_type: string | null
  entity_id: number | null
  created_at: string
}

export interface ActivityEvent {
  id: string
  type: string
  subtype: string
  timestamp: string
  title: string
  description: string | null
  detail: string | null
  user_name: string | null
  contact_name?: string | null
  icon: string
  /** A dónde lleva pulsar el evento (tarea, resumen…); null si no tiene página propia. */
  link_url?: string | null
}

export interface WeeklyTimesheetTask {
  task_id: number | null
  task_title: string
  client_name: string | null
  daily_minutes: Record<string, number>
  total_minutes: number
}

export interface WeeklyTimesheet {
  week_start: string
  week_end: string
  days: string[]
  users: {
    user_id: number
    full_name: string
    daily_minutes: Record<string, number>
    total_minutes: number
    tasks: WeeklyTimesheetTask[]
  }[]
}

export interface AdminActiveTimer {
  id: number
  user_id: number
  user_name: string
  user_email: string
  task_id: number | null
  task_title: string | null
  client_name: string | null
  started_at: string
  elapsed_seconds: number
}

export interface MonthlyClose {
  year: number
  month: number
  reviewed_numbers: boolean
  reviewed_margin: boolean
  reviewed_cash_buffer: boolean
  reviewed_reinvestment: boolean
  reviewed_debt: boolean
  reviewed_taxes: boolean
  reviewed_personal: boolean
  reviewed_holded: boolean
  responsible_name: string
  notes: string
  updated_at?: string | null
}

export interface FinancialSettings {
  tax_reserve: number
  credit_limit: number
  credit_used: number
  credit_utilization: number
  monthly_close_day: number
  credit_alert_pct: number
  tax_reserve_target_pct: number
  default_vat_rate: number
  corporate_tax_rate: number
  irpf_retention_rate: number
  cash_start: number
  advisor_expense_alert_pct: number
  advisor_margin_warning_pct: number
  ai_provider: string
  ai_model: string
  ai_api_url: string
}

export interface SearchResults {
  clients: { id: number; name: string; company: string | null; status: string }[]
  projects: { id: number; name: string; client_name: string | null; status: string }[]
  tasks: { id: number; title: string; client_name: string | null; status: string }[]
  leads: { id: number; company_name: string; contact_name: string | null; status: string }[]
  digests?: { id: number; client_name: string; period_start: string; period_end: string }[]
  notes?: { id: number; text: string; status: string }[]
  /** Documentación de clientes. `drive`: la carpeta de Drive (id = cliente). */
  docs?: { kind: "note" | "link" | "file" | "drive"; id: number; title: string; topic: string | null; url: string | null; client_id: number; client_name: string }[]
}


/** Fila "Operación" del dashboard. `null` = sin acceso a la fuente de esa cifra. */
export interface DashboardOperations {
  recurring_fee: { total: number; clients: number } | null
  projects_at_risk: { count: number; items: { id: number; name: string; reasons: string[] }[] } | null
  clients_to_act: { count: number; items: { id: number; name: string; reason: string | null }[] } | null
  digests_unsent: {
    count: number
    month: string
    period_start: string
    period_end: string
    items: { id: number; name: string; reason?: string | null }[]
  } | null
}
