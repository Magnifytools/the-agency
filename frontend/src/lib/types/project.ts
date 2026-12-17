import type { ProjectStatus, PhaseStatus } from "./common"

export type PhaseType = "standard" | "milestone" | "sprint"
export type PhaseColor = "slate" | "blue" | "green" | "amber" | "orange" | "red" | "purple" | "pink" | "teal"

/** Una fase del proyecto. En la interfaz: "iniciativa" (inicio-fin) o "hito" (milestone, un día). */
export interface ProjectPhase {
  id: number
  name: string
  description: string | null
  order_index: number
  phase_type?: PhaseType
  start_date: string | null
  due_date: string | null
  completed_at: string | null
  status: PhaseStatus
  color?: PhaseColor | null
  owner_id?: number | null
  owner_name?: string | null
  show_in_week?: boolean
  project_id: number
  created_at: string
  updated_at: string
  tasks_created?: number | null
  tasks_scheduled?: number | null
  tasks_moved?: number | null
}

export interface PhaseCreateInput {
  name: string
  phase_type: PhaseType
  start_date?: string | null
  due_date?: string | null
  description?: string | null
  color?: PhaseColor | null
  owner_id?: number | null
  show_in_week?: boolean
  task_titles?: string[]
  /** Tareas con responsable y estimación (escritas en texto: "@ana", "(2h)"). */
  tasks?: PhaseTaskSeed[]
  distribute_tasks?: boolean
}

export interface PhaseTaskSeed {
  title: string
  assigned_to?: number | null
  estimated_minutes?: number | null
}

export interface PhaseTasksAddResult {
  phase_id: number
  created: number
  scheduled: number
  first_day: string | null
  last_day: string | null
}

export interface RoadmapPlanResult {
  phases: ProjectPhase[]
  tasks_created: number
  tasks_scheduled: number
}

export type PhaseUpdateInput = Partial<Omit<PhaseCreateInput, "task_titles" | "tasks" | "distribute_tasks">> & {
  status?: PhaseStatus
  order_index?: number
  /** Al cambiar las fechas, llevar sus tareas planificadas (de hoy en adelante). */
  move_tasks?: boolean
}

/** Iniciativa o hito de cualquier proyecto en la Semana de Tareas. */
export interface RoadmapItem {
  id: number
  name: string
  phase_type: PhaseType
  status: PhaseStatus
  color: PhaseColor | null
  start_date: string
  due_date: string
  project_id: number
  project_name: string
  client_id: number | null
  client_name: string | null
  owner_id: number | null
  owner_name: string | null
  open_tasks: number
  total_tasks: number
}

export interface Project {
  id: number
  name: string
  description: string | null
  project_type: string | null
  start_date: string | null
  target_end_date: string | null
  actual_end_date: string | null
  status: ProjectStatus
  progress_percent: number | null
  budget_hours: number | null
  weekly_hours_budget: number | null
  monthly_hours_budget: number | null
  budget_amount: number | null
  gsc_url: string | null
  ga4_property_id: string | null
  is_recurring: boolean
  pricing_model: string | null
  monthly_fee: number | null
  unit_price: number | null
  unit_label: string | null
  scope: string | null
  client_id: number
  client_name: string | null
  owner_id: number | null
  owner_name: string | null
  requires_task_review: boolean
  phases: ProjectPhase[]
  task_count: number | null
  completed_task_count: number | null
  hours_used: number | null
  hours_used_week: number | null
  hours_used_month: number | null
  effective_weekly_hours_budget: number | null
  effective_monthly_hours_budget: number | null
  /** Lo que sobra (o el exceso) de un mes pasa al siguiente. */
  hours_carryover: boolean
  /** Techo de ESTE mes con el arrastre (sólo en la ficha y con lectura de horas). */
  month_hours_budget?: number | null
  /** Horas que pasan del mes anterior: + sobran, − exceso; null si no aplica. */
  month_hours_carried?: number | null
  closing_status: ProjectClosingStatus | null
  created_at: string
  updated_at: string
}

export interface ProjectClosingStatus {
  target_end_date: string
  days_left: number
  overdue: boolean
  budget_hours: number | null
  used_hours: number
  remaining_hours: number | null
  hours_pct: number | null
  time_pct: number | null
  pace_risk: boolean
  status: "ok" | "warning" | "over"
}

export interface ProjectLifecycleTaskSample {
  id: number
  title: string
  status: string
  href: string | null
}

export interface ProjectLifecycleTimerSample {
  id: number
  task_id: number
  href: string | null
}

export interface ProjectLifecycleCount<T> {
  total: number
  sample: T[]
}

export interface ProjectLifecycleRecurrence {
  templates: number
  paused: number
  suppressed_after_close: number
}

export interface ProjectClosePreview {
  project_id: number
  target: "completed" | "cancelled"
  current_status: ProjectStatus
  expected_updated_at: string
  preview_revision: string
  can_close: boolean
  blockers: {
    active_tasks: ProjectLifecycleCount<ProjectLifecycleTaskSample>
    waiting_count: number
    in_review_count: number
    active_timers: ProjectLifecycleCount<ProjectLifecycleTimerSample>
  }
  recurrence: ProjectLifecycleRecurrence
}

export interface ProjectReopenPreview {
  project_id: number
  current_status: ProjectStatus
  expected_updated_at: string
  preview_revision: string
  can_reopen: boolean
  recurrence: ProjectLifecycleRecurrence
  message: string
}

export interface ProjectCycleTask {
  id: number
  title: string
  status: string
  scheduled_date: string | null
  completed_at: string | null
}

export interface ProjectMonthlyCycle {
  project_id: number
  month: string
  period_start: string
  period_end: string
  planned_count: number
  completed_in_month_count: number
  total_minutes: number | null
  used_hours: number | null
  budget_hours: number | null
  base_budget_hours?: number | null
  carried_hours?: number | null
  remaining_hours: number | null
  tasks: ProjectCycleTask[]
}

export interface ProjectListItem {
  id: number
  name: string
  project_type: string | null
  start_date: string | null
  target_end_date: string | null
  status: ProjectStatus
  progress_percent: number | null
  client_id: number
  client_name: string | null
  owner_id: number | null
  owner_name: string | null
  requires_task_review: boolean
  gsc_url: string | null
  ga4_property_id: string | null
  is_recurring: boolean
  pricing_model: string | null
  monthly_fee: number | null
  phase_count: number
  task_count: number | null
  completed_task_count: number | null
}

export interface ProjectCreate {
  name: string
  description?: string | null
  project_type?: string | null
  start_date?: string | null
  target_end_date?: string | null
  budget_hours?: number | null
  weekly_hours_budget?: number | null
  monthly_hours_budget?: number | null
  hours_carryover?: boolean
  budget_amount?: number | null
  gsc_url?: string | null
  ga4_property_id?: string | null
  is_recurring?: boolean
  pricing_model?: string | null
  monthly_fee?: number | null
  unit_price?: number | null
  unit_label?: string | null
  scope?: string | null
  client_id: number
  owner_id?: number | null
  requires_task_review?: boolean
}

export interface ProjectTemplate {
  id?: number
  name: string
  description?: string | null
  phase_count: number
  task_count: number
  pricing_model?: string | null
  monthly_fee?: number | null
  is_recurring?: boolean
}

export interface ProjectTemplateDetail {
  id: number
  key: string
  name: string
  description: string | null
  project_type: string | null
  is_recurring: boolean
  phases: { name: string; default_days: number }[]
  default_tasks: { phase: number; title: string; minutes: number }[]
  pricing_model: string | null
  monthly_fee: number | null
  created_at: string | null
}

export interface ProjectDraft {
  name: string
  description?: string
  project_type?: string
  is_recurring?: boolean
  budget_amount?: number
  start_date?: string
  target_end_date?: string
  client_name?: string
  pricing_model?: string
  monthly_fee?: number
  unit_price?: number
  unit_label?: string
  scope?: string
  owner_id?: number | null
}

export interface ProjectTeamBreakdown {
  user_id: number
  user_name: string
  total_minutes: number
  entries_count: number
}

export interface ProjectTimeReport {
  project_id: number
  project_name: string
  client_id: number
  client_name: string
  total_minutes: number
  entries_count: number
  team_breakdown: ProjectTeamBreakdown[]
}

// Communications
export type CommunicationChannel = "email" | "call" | "meeting" | "whatsapp" | "slack" | "other"
export type CommunicationDirection = "inbound" | "outbound"

export interface Communication {
  id: number
  channel: CommunicationChannel
  direction: CommunicationDirection
  subject: string | null
  summary: string
  contact_name: string | null
  occurred_at: string
  requires_followup: boolean
  followup_date: string | null
  followup_notes: string | null
  client_id: number
  user_id: number
  user_name: string | null
  created_at: string
  updated_at: string
}

export interface CommunicationCreate {
  channel: CommunicationChannel
  direction: CommunicationDirection
  subject?: string | null
  summary: string
  contact_name?: string | null
  occurred_at: string
  requires_followup?: boolean
  followup_date?: string | null
  followup_notes?: string | null
}

// AI Email Draft
export interface EmailDraftRequest {
  client_id: number
  purpose: string
  contact_name?: string | null
  reply_to_id?: number | null
  project_context?: string | null
}

export interface EmailDraftResponse {
  subject: string
  body: string
  tone: string
  suggested_followup: string | null
}

// PM Insights
export type InsightType = "deadline" | "stalled" | "overdue" | "followup" | "workload" | "suggestion" | "operational_suggestion" | "financial" | "quality"
export type InsightPriority = "high" | "medium" | "low"
export type InsightStatus = "active" | "dismissed" | "acted"

export interface Insight {
  id: number
  insight_type: InsightType
  priority: InsightPriority
  title: string
  description: string
  suggested_action: string | null
  status: InsightStatus
  dismissed_at: string | null
  acted_at: string | null
  generated_at: string
  expires_at: string | null
  user_id: number | null
  client_id: number | null
  project_id: number | null
  task_id: number | null
  client_name: string | null
  project_name: string | null
  task_title: string | null
  created_at: string
  updated_at: string
}

export interface InsightCount {
  total: number
  high: number
  medium: number
  low: number
}

export interface DailyBriefing {
  date: string
  greeting: string
  priorities: { id: number; title: string; client: string | null; due: string | null }[]
  alerts: { id: number; title: string; client: string | null; days_overdue: number }[]
  followups: { client: string | null; subject: string; followup_date: string | null }[]
  suggestion: string | null
  discord_content: string
}

// Alert Settings
export interface AlertSettings {
  id: number
  user_id: number
  days_without_activity: number
  days_before_deadline: number
  days_without_contact: number
  max_tasks_per_week: number
}

export interface AlertSettingsUpdate {
  days_without_activity?: number
  days_before_deadline?: number
  days_without_contact?: number
  max_tasks_per_week?: number
}

// Growth Operations
export type GrowthFunnelStage = "referral" | "desire" | "activate" | "revenue" | "retention" | "other"
export type GrowthStatus = "idea" | "in_progress" | "completed" | "discarded"

export interface GrowthIdea {
  id: number
  title: string
  description: string | null
  funnel_stage: GrowthFunnelStage
  target_kpi: string | null
  status: GrowthStatus
  impact: number
  confidence: number
  ease: number
  ice_score: number
  experiment_start_date: string | null
  experiment_end_date: string | null
  results_notes: string | null
  is_successful: boolean | null
  project_id: number | null
  task_id: number | null
  project_name: string | null
  task_title: string | null
  created_at: string
  updated_at: string
}

export interface GrowthIdeaCreate {
  title: string
  description?: string | null
  funnel_stage?: GrowthFunnelStage
  target_kpi?: string | null
  status?: GrowthStatus
  impact?: number
  confidence?: number
  ease?: number
  experiment_start_date?: string | null
  experiment_end_date?: string | null
  results_notes?: string | null
  is_successful?: boolean | null
  project_id?: number | null
  task_id?: number | null
}

export interface GrowthIdeaUpdate {
  title?: string
  description?: string | null
  funnel_stage?: GrowthFunnelStage
  target_kpi?: string | null
  status?: GrowthStatus
  impact?: number
  confidence?: number
  ease?: number
  experiment_start_date?: string | null
  experiment_end_date?: string | null
  results_notes?: string | null
  is_successful?: boolean | null
  project_id?: number | null
  task_id?: number | null
}
