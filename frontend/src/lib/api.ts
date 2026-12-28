import type { ProjectTasksResponse } from "@/lib/project-work"
import { filenameFromDisposition, type PdfFile } from "@/lib/pdf-download"
import axios, { type GenericAbortSignal, type InternalAxiosRequestConfig } from "axios"
import { toast } from "sonner"
import type { UploadProgressHandler } from "@/hooks/use-file-upload"
import type {
  ClientGbpView,
  GbpCandidate,
  GbpDisconnectResult,
  GbpStatus,
  ClientLeads,
  SeoAnnotations,
  SeoNoteInput,
  SeoTimeline,
  SeoImpact,
  SeoDecay,
  ClientSeoSummary,
  ClientMetricsSummary,
  ClientMetricsLive,
  MetricsQuery,
  PageSpeedResult,
  SeoGroupsResponse,
  SeoMoversParams,
  SeoMoversResponse,
  SeoPageGroup,
  SeoPageRow,
  SeoQueryHistory,
  SeoQueryRow,
  SeoWindowDays,
  UptimeOverview,
  ClientUptimeTargets,
  UptimeTarget,
  UptimeProbeResult,
  UptimeHistory,
  ClientSlackSettings,
  ClientSlackSettingsInput,
  ClientWebWatches,
  WebWatch,
  WebWatchInput,
  WebWatchUpdate,
  WebBulkResult,
  WebCheckAccepted,
  WebCheckProgress,
  WebWatchDetail,
  WebSnapshotRow,
  WebWatchPreview,
  WebWatchPreviewInput,
  WebChange,
  WebChangeList,
  WebChangeFilters,
  WebChangeDetail,
  WebTextDiff,
  WebHtmlDiff,
  WebSeverity,
  WebSweepRun,
  WebRunError,
  WebChangeSettings,
  WebCaptureSettingsInput,
  WebCalendarSettingsInput,
  TaskAgendaSection,
  SearchResults,
  PaginatedResponse,
  Client,
  ClientCreate,
  ClientOnboardingCreate,
  ClientOnboardingResult,
  ClientExtract,
  ClientDocument,
  ClientSummary,
  Task,
  TaskCreate,
  TaskStatus,
  RecurrenceSummary,
  TaskCategory,
  AgendaSubtask,
  ChecklistItem,
  TaskComment,
  TaskAttachment,
  TokenResponse,
  User,
  UserCreate,
  UserAccess,
  DeactivationImpact,
  TimeEntry,
  TimeEntryCreate,
  ActiveTimer,
  WeeklyTimesheet,
  AdminActiveTimer,
  ProjectTimeReport,
  ClientTimeReport,
  BalanceSnapshot,
  BalanceSnapshotCreate,
  DashboardOverview,
  DashboardOperations,
  DashboardFinancialOverview,
  ProfitabilityResponse,
  TeamMemberSummary,
  MonthlyClose,
  FinancialSettings,
  Project,
  ProjectMonthlyCycle,
  ProjectListItem,
  ProjectCreate,
  ProjectDraft,
  ProjectTemplate,
  ProjectTemplateDetail,
  ProjectPhase,
  PhaseCreateInput,
  PhaseUpdateInput,
  PhaseTaskSeed,
  PhaseTasksAddResult,
  RoadmapPlanResult,
  RoadmapItem,
  Communication,
  CommunicationCreate,
  Insight,
  InsightCount,
  DailyBriefing,
  AlertSettings,
  AlertSettingsUpdate,
  Proposal,
  ProposalCreate,
  ProposalUpdate,
  ProposalStatusUpdate,
  ServiceTemplate,
  GrowthIdea,
  GrowthIdeaCreate,
  ChangeEntry,
  UndoResult,
  CommandContext,
  CommandReceipt,
  GrowthIdeaUpdate,
  Income,
  IncomeCreate,
  Expense,
  ExpenseCreate,
  ExpenseCategory,
  ExpenseCategoryCreate,
  Tax,
  TaxCreate,
  Forecast,
  ForecastCreate,
  ForecastVsActual,
  RunwayResponse,
  FinancialInsight,
  AdvisorTask,
  AdvisorAiBrief,
  AdvisorOverview,
  CsvPreviewResponse,
  CsvImportRequest,
  CsvImportResponse,
  CsvMapping,
  SyncLog,
  Digest,
  DigestGenerateRequest,
  DigestUpdateRequest,
  DigestRenderResponse,
  Lead,
  LeadCreate,
  LeadDetail,
  LeadActivity,
  PipelineSummary,
  LeadReminder,
  LeadFunnel,
  HoldedSyncResult,
  HoldedSyncStatus,
  HoldedSyncLog,
  HoldedInvoice,
  HoldedExpense,
  HoldedDashboard,
  HoldedConfig,
  HoldedTestConnection,
  DailyUpdate,
  DailySubmitRequest,
  DailyPrefill,
  DailyDiscordResponse,
  EmailDraftRequest,
  EmailDraftResponse,
  ClientContact,
  ClientContactCreate,
  ClientDashboard,
  ClientPanelDays,
  ClientSearchPanel,
  ClientStatusRow,
  ClientCohort,
  CapacityMember,
  CapacityMemberDetail,
  ActivityEvent,
  NotificationItem,
  InvestmentCalculateRequest,
  InvestmentCalculateResponse,
  InboxNote,
  InboxNoteCreate,
  InboxNoteUpdate,
  JobRuntimeResponse,
  OperationalUsage,
  AppSuggestion,
  ClientWebHealth,
  TaskPublishCheck,
  BingAccountSites,
  BingCheckResult,
  BingPageQueries,
  ClientBingConnection,
  ClientEngineView,
  EngineClientOption,
} from "./types"

export const CSRF_COOKIE_NAME = "agency_csrf_token"

// Un adjunto de 20 MB con mala conexión pasa de los 30 s por defecto.
const UPLOAD_TIMEOUT_MS = 300_000

export const api = axios.create({
  baseURL: "/api",
  timeout: 30_000,
  withCredentials: true,
})

type SessionRequestConfig = InternalAxiosRequestConfig & {
  agencySessionEpoch?: number
}

let sessionEpoch = 0
let sessionAbortController = new AbortController()

/**
 * Starts a new authenticated browser session. Requests from the old session
 * are aborted and their responses can no longer expire the new session.
 */
export function beginApiSessionTransition() {
  sessionEpoch += 1
  sessionAbortController.abort()
  sessionAbortController = new AbortController()
  return sessionEpoch
}

function isLogoutRequest(url: string) {
  return url.includes("/auth/logout")
}

function withSessionAbortSignal(requestSignal?: GenericAbortSignal) {
  if (!requestSignal) return sessionAbortController.signal

  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([sessionAbortController.signal, requestSignal as AbortSignal])
  }

  const combined = new AbortController()
  const abort = () => combined.abort()
  if (requestSignal.aborted || sessionAbortController.signal.aborted) {
    abort()
    return combined.signal
  }
  sessionAbortController.signal.addEventListener("abort", abort, { once: true })
  requestSignal.addEventListener?.("abort", abort, { once: true })
  return combined.signal
}

function getCookie(name: string): string | null {
  if (typeof document === "undefined") return null
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${name}=`))
  if (!match) return null
  return decodeURIComponent(match.substring(name.length + 1))
}

api.interceptors.request.use((config) => {
  const sessionConfig = config as SessionRequestConfig
  config.headers["X-Agency-Client"] = "web"
  sessionConfig.agencySessionEpoch = sessionEpoch
  // Logout must keep its own request alive: it clears the cookie that belongs
  // to the session being ended, even while a later login is queued.
  if (!isLogoutRequest(String(config.url || ""))) {
    config.signal = withSessionAbortSignal(config.signal)
  }
  const csrfToken = getCookie(CSRF_COOKIE_NAME)
  if (csrfToken) {
    config.headers["X-CSRF-Token"] = csrfToken
  }
  return config
})

api.interceptors.response.use(
  (res) => res,
  (error) => {
    if (axios.isCancel(error) || error.code === "ERR_CANCELED") {
      return Promise.reject(error)
    }
    const method = String(error.config?.method || "").toLowerCase()
    const isGetRequest = method === "get"
    const requestUrl = String(error.config?.url || "")
    if (error.response) {
      const status = error.response.status
      if (status === 401) {
        const isAuthRequest =
          requestUrl.includes("/auth/login") ||
          requestUrl.includes("/auth/me") ||
          requestUrl.includes("/auth/logout")
        const responseEpoch = (error.config as SessionRequestConfig | undefined)?.agencySessionEpoch
        if (!isAuthRequest && responseEpoch === sessionEpoch) {
          // Signal AuthContext to clear user — ProtectedRoute handles redirect
          localStorage.removeItem("token")
          window.dispatchEvent(new Event("auth:expired"))
        }
      } else if (status === 403) {
        // GET 403: silencioso — PermissionRoute ya redirige antes de que llegue aquí
        // Mutation 403: aviso al usuario
        if (!isGetRequest) {
          toast.error("No tienes permisos para esta acción")
        }
      } else if (status >= 500) {
        // Silenciar errores de shell global (inbox, badges) para no contaminar la UI
        const isShellRequest =
          requestUrl.includes("/inbox/count") ||
          requestUrl.includes("/holded/config")
        // La página de dailys ya muestra el detalle del 502 ("El texto sigue guardado...")
        const isDailyEnrichment = /\/dailys\/\d+\/reparse$/.test(requestUrl)
        if (!isShellRequest && !isDailyEnrichment) {
          toast.error("Error del servidor. Intenta de nuevo.")
        }
      }
    } else if (error.request) {
      if (!isGetRequest) {
        toast.error("Error de conexión. Verifica tu red.")
      }
    }
    return Promise.reject(error)
  }
)

// Auth
export const authApi = {
  login: (email: string, password: string) =>
    api.post<TokenResponse>("/auth/login", { email, password }).then((r) => r.data),
  logout: () => api.post<void>("/auth/logout").then((r) => r.data),
  me: () => api.get<User>("/auth/me").then((r) => r.data),
  changePassword: (current_password: string, new_password: string) =>
    api.post<{ message: string }>("/auth/change-password", { current_password, new_password }).then((r) => r.data),
}

// Clients
export type ClientSort = "created" | "seo_change_asc" | "seo_change_desc"

export const clientsApi = {
  list: (params?: { status?: string; cohort?: ClientCohort; page?: number; page_size?: number; sort?: ClientSort }) =>
    api.get<PaginatedResponse<Client>>("/clients", { params }).then((r) => r.data),
  listAll: (status?: string, cohort?: ClientCohort) =>
    api.get<PaginatedResponse<Client>>("/clients", { params: { ...(status && { status }), ...(cohort && { cohort }), page_size: 1000 } }).then((r) => r.data.items),
  get: (id: number) => api.get<Client>(`/clients/${id}`).then((r) => r.data),
  create: (data: ClientCreate) => api.post<Client>("/clients", data).then((r) => r.data),
  onboard: (data: ClientOnboardingCreate, requestKey: string) =>
    api.post<ClientOnboardingResult>("/clients/onboarding", data, { headers: { "X-Agency-Request-Key": requestKey } }).then((r) => r.data),
  recoverOnboarding: (requestKey: string) =>
    api.post<ClientOnboardingResult>(`/clients/onboarding-attempts/${encodeURIComponent(requestKey)}/recover`).then((r) => r.data),
  update: (id: number, data: Partial<ClientCreate>) =>
    api.put<Client>(`/clients/${id}`, data).then((r) => r.data),
  delete: (id: number) => api.delete<Client>(`/clients/${id}`).then((r) => r.data),
  hardDelete: (id: number) => api.delete(`/clients/${id}/hard`).then((r) => r.data),
  summary: (id: number) => api.get<ClientSummary>(`/clients/${id}/summary`).then((r) => r.data),
  aiAdvice: (id: number) =>
    api.post<{ recommendations: Array<{ priority: "high" | "medium" | "low"; category: string; title: string; description: string; action: string }> }>(`/clients/${id}/ai-advice`).then((r) => r.data),
  recentTimeEntries: (id: number, limit = 10) =>
    api.get<Array<{ id: number; date: string; started_at: string | null; minutes: number; notes: string | null; task_title: string | null; user_name: string | null }>>(`/clients/${id}/recent-time-entries`, { params: { limit } }).then((r) => r.data),
  whatIf: (clientId: number) => api.get(`/clients/${clientId}/what-if`).then((r) => r.data),
  extractContext: (params: { file?: File; rawText?: string }) => {
    const form = new FormData()
    if (params.file) form.append("file", params.file)
    if (params.rawText) form.append("raw_text", params.rawText)
    return api.post<ClientExtract>("/clients/extract-context", form).then((r) => r.data)
  },
  documents: {
    list: (clientId: number) =>
      api.get<ClientDocument[]>(`/clients/${clientId}/documents`).then((r) => r.data),
    upload: (clientId: number, file: File, description?: string, onUploadProgress?: UploadProgressHandler, topic?: string) => {
      const form = new FormData()
      form.append("file", file)
      if (description) form.append("description", description)
      if (topic) form.append("topic", topic)
      return api.post<ClientDocument>(`/clients/${clientId}/documents`, form, { onUploadProgress, timeout: UPLOAD_TIMEOUT_MS }).then((r) => r.data)
    },
    update: (clientId: number, docId: number, data: { topic?: string; description?: string | null }) =>
      api.patch<ClientDocument>(`/clients/${clientId}/documents/${docId}`, data).then((r) => r.data),
    downloadUrl: (clientId: number, docId: number) =>
      `/api/clients/${clientId}/documents/${docId}/download`,
    delete: (clientId: number, docId: number) =>
      api.delete(`/clients/${clientId}/documents/${docId}`),
  },
}

// Tasks
export const tasksApi = {
  list: (params?: { client_id?: number; status?: string; category_id?: number; project_id?: number; assigned_to?: number | string; priority?: string; overdue?: boolean; no_date?: boolean; no_estimate?: boolean; no_project?: boolean; scheduled_date?: string; due_date_from?: string; due_date_to?: string; scheduled_date_from?: string; scheduled_date_to?: string; unscheduled?: boolean; completed_from?: string; is_recurring?: boolean; timer_eligible?: boolean; timer_scope?: "assigned" | "assigned_or_created"; retirement?: "active" | "retired"; search?: string; page?: number; page_size?: number }) =>
    api.get<PaginatedResponse<Task>>("/tasks", { params }).then((r) => r.data),
  agendaSubtasks: (date: string) =>
    api.get<AgendaSubtask[]>("/tasks/agenda/subtasks", { params: { date } }).then((r) => r.data),
  agenda: (params: { date: string; section: TaskAgendaSection; assigned_to?: number | "me" | "unassigned" | "all"; timezone_offset_minutes?: number; page?: number; page_size?: number }) =>
    api.get<PaginatedResponse<Task>>("/tasks/agenda", { params }).then((r) => r.data),
  listAll: async (params?: { client_id?: number; status?: string; category_id?: number; project_id?: number; assigned_to?: number | string; priority?: string; overdue?: boolean; scheduled_date?: string; due_date_from?: string; due_date_to?: string; scheduled_date_from?: string; scheduled_date_to?: string; is_recurring?: boolean; timer_eligible?: boolean; timer_scope?: "assigned" | "assigned_or_created" }) => {
    const items: Task[] = []
    let page = 1
    let total = Infinity
    while (items.length < total) {
      const response = await api.get<PaginatedResponse<Task>>("/tasks", { params: { ...params, page, page_size: 1000 } })
      const batch = response.data.items
      items.push(...batch)
      total = response.data.total
      if (batch.length === 0) break
      page += 1
    }
    return items
  },
  get: (id: number) => api.get<Task>(`/tasks/${id}`).then((r) => r.data),
  create: (data: TaskCreate) => api.post<Task>("/tasks", data).then((r) => r.data),
  update: (id: number, data: Partial<TaskCreate>) =>
    api.put<Task>(`/tasks/${id}`, data).then((r) => r.data),
  /** Arrastrar: la lista donde queda (en orden) y, si cambia, estado o día. */
  move: (id: number, data: { ordered_ids: number[]; status?: TaskStatus; scheduled_date?: string | null }) =>
    api.post<{ task: Task; ranks: Record<string, string> }>(`/tasks/${id}/move`, data).then((r) => r.data),
  carryoverDecision: (id: number, data: {
    action: "reschedule" | "wait" | "complete" | "retire"
    expected_updated_at: string
    scheduled_date?: string
    waiting_for?: string
    follow_up_date?: string
    reason?: string
  }) => api.post<Task>(`/tasks/${id}/carryover-decision`, data).then((r) => r.data),
  restore: (id: number, expected_updated_at: string) =>
    api.post<Task>(`/tasks/${id}/restore`, { expected_updated_at }).then((r) => r.data),
  recurrencePreview: (data: Pick<TaskCreate, "is_recurring" | "recurrence_pattern" | "recurrence_day" | "recurrence_weekdays" | "recurrence_anchor_date" | "recurrence_end_date" | "client_id" | "project_id" | "phase_id" | "recurrence_paused" | "assigned_to">) =>
    api.post<RecurrenceSummary>("/tasks/recurrence-preview", data).then((r) => r.data),
  delete: (id: number) => api.delete(`/tasks/${id}`).then((r) => r.data),
  bulkUpdate: (ids: number[], updates: Record<string, unknown>) =>
    api.patch<{ updated: number; failed: number; requested: number; results: Array<{ id: number; updated: boolean; detail?: string }> }>("/tasks/bulk/update", { ids, updates }).then((r) => r.data),
  bulkDelete: (ids: number[]) =>
    api.post<{ deleted: number; errors: number; requested: number }>("/tasks/bulk/delete", { ids }).then((r) => r.data),
  checklist: {
    list: (taskId: number) => api.get<ChecklistItem[]>(`/tasks/${taskId}/checklist`).then((r) => r.data),
    create: (taskId: number, text: string, assigned_to?: number | null, due_date?: string | null, description?: string | null) =>
      api.post<ChecklistItem>(`/tasks/${taskId}/checklist`, { text, assigned_to, due_date, description }).then((r) => r.data),
    update: (taskId: number, itemId: number, data: Partial<{ text: string; description: string | null; is_done: boolean; assigned_to: number | null; due_date: string | null }>) =>
      api.put<ChecklistItem>(`/tasks/${taskId}/checklist/${itemId}`, data).then((r) => r.data),
    delete: (taskId: number, itemId: number) =>
      api.delete(`/tasks/${taskId}/checklist/${itemId}`).then((r) => r.data),
  },
  comments: {
    list: (taskId: number) =>
      api.get<TaskComment[]>(`/tasks/${taskId}/comments`).then((r) => r.data),
    create: (taskId: number, text: string, mentionIds: number[] = []) =>
      api.post<TaskComment>(`/tasks/${taskId}/comments`, { text, mention_ids: mentionIds }).then((r) => r.data),
    delete: (taskId: number, commentId: number) =>
      api.delete(`/tasks/${taskId}/comments/${commentId}`).then((r) => r.data),
  },
  // Claude redacta hasta ~8.000 tokens: el backend corta a 100 s.
  draft: (taskId: number) =>
    api.post<TaskComment>(`/tasks/${taskId}/draft`, {}, { timeout: 120_000 }).then((r) => r.data),
  // Revisión tras publicar: la hace el job `publish_checks`; el POST sólo la pone en cola.
  publishCheck: {
    get: (taskId: number) =>
      api.get<TaskPublishCheck>(`/tasks/${taskId}/publish-check`).then((r) => r.data),
    retry: (taskId: number) =>
      api.post<TaskPublishCheck>(`/tasks/${taskId}/publish-check`).then((r) => r.data),
  },
  attachments: {
    list: (taskId: number) =>
      api.get<TaskAttachment[]>(`/tasks/${taskId}/attachments`).then((r) => r.data),
    upload: (taskId: number, file: File, onUploadProgress?: UploadProgressHandler) => {
      const fd = new FormData()
      fd.append("file", file)
      return api.post<TaskAttachment>(`/tasks/${taskId}/attachments`, fd, {
        onUploadProgress,
        timeout: UPLOAD_TIMEOUT_MS,
      }).then((r) => r.data)
    },
    download: (taskId: number, attachmentId: number) =>
      api.get(`/tasks/${taskId}/attachments/${attachmentId}/download`, { responseType: "blob" }).then((r) => r.data),
    delete: (taskId: number, attachmentId: number) =>
      api.delete(`/tasks/${taskId}/attachments/${attachmentId}`).then((r) => r.data),
  },
}

// Time Entries
export const timeEntriesApi = {
  list: (params?: { task_id?: number; user_id?: number; date_from?: string; date_to?: string }) =>
    api.get<TimeEntry[]>("/time-entries", { params }).then((r) => r.data),
  weekly: (week_start?: string) =>
    api.get<WeeklyTimesheet>("/time-entries/weekly", { params: week_start ? { week_start } : {} }).then((r) => r.data),
  create: (data: TimeEntryCreate) => api.post<TimeEntry>("/time-entries", data).then((r) => r.data),
  update: (id: number, data: { minutes?: number; notes?: string; task_id?: number }) =>
    api.put<TimeEntry>(`/time-entries/${id}`, data).then((r) => r.data),
  delete: (id: number) => api.delete(`/time-entries/${id}`).then((r) => r.data),
  exportCsv: (params?: { date_from?: string; date_to?: string; user_id?: number; client_id?: number; project_id?: number }) =>
    api.get("/time-entries/export", { params, responseType: "blob" }).then((r) => r.data),
  byProject: (params?: { date_from?: string; date_to?: string; client_id?: number }) =>
    api.get<ProjectTimeReport[]>("/time-entries/by-project", { params }).then((r) => r.data),
  byClient: (params?: { date_from?: string; date_to?: string }) =>
    api.get<ClientTimeReport[]>("/time-entries/by-client", { params }).then((r) => r.data),
  adminTimers: () =>
    api.get<AdminActiveTimer[]>("/admin/timers/active").then((r) => r.data),
}

// Timer
export const timerApi = {
  start: (data: { task_id?: number | null; notes?: string }) =>
    api.post<ActiveTimer>("/timer/start", data).then((r) => r.data),
  stop: (timerId: number, options: { notes?: string; minutes?: number } = {}) =>
    api.post<TimeEntry>("/timer/stop", { timer_id: timerId, ...options }).then((r) => r.data),
  pause: () => api.post<ActiveTimer>("/timer/pause").then((r) => r.data),
  resume: () => api.post<ActiveTimer>("/timer/resume").then((r) => r.data),
  active: () =>
    api.get<ActiveTimer>("/timer/active").then((r) => r.data).catch((err) => {
      if (err.response?.status === 204) return null
      throw err
    }),
}

// Users
export const usersApi = {
  list: (params?: { page?: number; page_size?: number }) =>
    api.get<PaginatedResponse<User>>("/users", { params }).then((r) => r.data),
  listAll: () =>
    api.get<PaginatedResponse<User>>("/users", { params: { page_size: 1000 } }).then((r) => r.data.items),
  create: (data: UserCreate) => api.post<User>("/users", data).then((r) => r.data),
  get: (id: number) => api.get<User>(`/users/${id}`).then((r) => r.data),
  update: (id: number, data: Partial<User>) => api.put<User>(`/users/${id}`, data).then((r) => r.data),
  deactivationImpact: (id: number) =>
    api.get<DeactivationImpact>(`/users/${id}/deactivation-impact`).then((r) => r.data),
  getAccess: (id: number) => api.get<UserAccess>(`/users/${id}/access`).then((r) => r.data),
  updateAccess: (id: number, access: UserAccess) =>
    api.put<UserAccess>(`/users/${id}/access`, access).then((r) => r.data),
}

// Dashboard
export const dashboardApi = {
  overview: (params?: { year?: number; month?: number }) =>
    api.get<DashboardOverview>("/dashboard/overview", { params }).then((r) => r.data),
  operations: () => api.get<DashboardOperations>("/dashboard/operations").then((r) => r.data),
  financialOverview: (params?: { year?: number; month?: number }) =>
    api.get<DashboardFinancialOverview>("/dashboard/overview/financial", { params }).then((r) => r.data),
  profitability: (params?: { year?: number; month?: number }) =>
    api.get<ProfitabilityResponse>("/dashboard/profitability", { params }).then((r) => r.data),
  team: (params?: { year?: number; month?: number }) =>
    api.get<TeamMemberSummary[]>("/dashboard/team", { params }).then((r) => r.data),
  monthlyClose: (params?: { year?: number; month?: number }) =>
    api.get<MonthlyClose>("/dashboard/monthly-close", { params }).then((r) => r.data),
  updateMonthlyClose: (data: Partial<MonthlyClose>, params?: { year?: number; month?: number }) =>
    api.put<MonthlyClose>("/dashboard/monthly-close", data, { params }).then((r) => r.data),
  financialSettings: () =>
    api.get<FinancialSettings>("/dashboard/financial-settings").then((r) => r.data),
  updateFinancialSettings: (data: Partial<FinancialSettings>) =>
    api.put<FinancialSettings>("/dashboard/financial-settings", data).then((r) => r.data),
  exportMonthlyClose: (params?: { year?: number; month?: number }) =>
    api.get("/dashboard/monthly-close/export", { params, responseType: "blob" }).then((r) => r.data),
  today: () => api.get("/dashboard/today").then((r) => r.data),
  alertsSummary: () => api.get("/dashboard/alerts-summary").then((r) => r.data),
  utilization: (params?: { year?: number; month?: number }) =>
    api.get("/dashboard/utilization", { params }).then((r) => r.data),
}

// Balance Snapshots
export const balanceApi = {
  latest: () => api.get<BalanceSnapshot | null>("/finance/balance/latest").then((r) => r.data),
  create: (data: BalanceSnapshotCreate) => api.post<BalanceSnapshot>("/finance/balance", data).then((r) => r.data),
  list: () => api.get<BalanceSnapshot[]>("/finance/balance").then((r) => r.data),
}

// Discord
export const discordApi = {
  preview: (date?: string) =>
    api.get<import("./types").DiscordPreview>("/discord/preview", { params: date ? { date } : {} }).then((r) => r.data),
  send: (params: { date: string; expected_revision: string }) =>
    api.post<import("./types").DeliveryReceipt>("/discord/send", null, { params }).then((r) => r.data),
  settings: () =>
    api.get<import("./types").DiscordSettings>("/discord/settings").then((r) => r.data),
  updateSettings: (data: Partial<import("./types").DiscordSettings>) =>
    api.put<import("./types").DiscordSettings>("/discord/settings", data).then((r) => r.data),
  testWebhook: (requestKey: string) =>
    api.post<import("./types").DeliveryReceipt>("/discord/test-webhook", null, {
      headers: { "X-Agency-Request-Key": requestKey },
    }).then((r) => r.data),
  sendDailySummary: (date?: string) =>
    api.post<import("./types").DeliveryReceipt>("/discord/send-daily-summary", null, { params: date ? { date } : {} }).then((r) => r.data),
  sendDigest: (digestId: number, content?: string) =>
    api.post<import("./types").DeliveryReceipt>(`/discord/send-digest/${digestId}`, { content }).then((r) => r.data),
  sendCustom: (content: string) =>
    api.post<import("./types").DeliveryReceipt>("/discord/send-custom", { content }, { headers: { "X-Agency-Send-Intent": "custom-v1" } }).then((r) => r.data),
  sendWeeklyReport: (weekStart?: string) =>
    api.post<import("./types").DeliveryReceipt>("/discord/send-weekly-report", null, { params: weekStart ? { week_start: weekStart } : {} }).then((r) => r.data),
}

// Task Categories
export const categoriesApi = {
  list: () => api.get<TaskCategory[]>("/task-categories").then((r) => r.data),
  create: (data: { name: string; default_minutes: number }) =>
    api.post<TaskCategory>("/task-categories", data).then((r) => r.data),
  update: (id: number, data: { name?: string; default_minutes?: number }) =>
    api.put<TaskCategory>(`/task-categories/${id}`, data).then((r) => r.data),
  delete: (id: number) => api.delete(`/task-categories/${id}`).then((r) => r.data),
}

// Projects
export const projectsApi = {
  list: (params?: { client_id?: number; status?: string; owner?: string; lifecycle?: "portfolio" | "archive"; project_type?: string; is_recurring?: boolean; period_from?: string; period_to?: string; page?: number; page_size?: number }) =>
    api.get<PaginatedResponse<ProjectListItem>>("/projects", { params }).then((r) => r.data),
  unassignedCount: () =>
    api.get<PaginatedResponse<ProjectListItem>>("/projects", { params: { lifecycle: "portfolio", owner: "unassigned", page_size: 1 } }).then((r) => r.data.total),
  listAll: (params?: { client_id?: number; status?: string; project_type?: string }) =>
    api.get<PaginatedResponse<ProjectListItem>>("/projects", { params: { ...params, page_size: 1000 } }).then((r) => r.data.items),
  get: (id: number) => api.get<Project>(`/projects/${id}`).then((r) => r.data),
  closePreview: (id: number, target: "completed" | "cancelled") =>
    api.get<import("./types").ProjectClosePreview>(`/projects/${id}/close-preview`, { params: { target } }).then((r) => r.data),
  close: (id: number, data: { target: "completed" | "cancelled"; expected_updated_at: string; preview_revision: string }) =>
    api.post<Project>(`/projects/${id}/close`, data).then((r) => r.data),
  reopenPreview: (id: number) =>
    api.get<import("./types").ProjectReopenPreview>(`/projects/${id}/reopen-preview`).then((r) => r.data),
  reopen: (id: number, data: { expected_updated_at: string; preview_revision: string }) =>
    api.post<Project>(`/projects/${id}/reopen`, data).then((r) => r.data),
  create: (data: ProjectCreate) => api.post<Project>("/projects", data).then((r) => r.data),
  update: (id: number, data: Partial<ProjectCreate> & { status?: string; progress_percent?: number }) =>
    api.put<Project>(`/projects/${id}`, data).then((r) => r.data),
  delete: (id: number) => api.delete(`/projects/${id}`).then((r) => r.data),
  templates: () => api.get<Record<string, ProjectTemplate>>("/projects/templates").then((r) => r.data),
  templateDetail: (id: number) => api.get<ProjectTemplateDetail>(`/projects/templates/${id}`).then((r) => r.data),
  createTemplate: (data: Record<string, unknown>) => api.post("/projects/templates", data).then((r) => r.data),
  updateTemplate: (id: number, data: Record<string, unknown>) => api.put(`/projects/templates/${id}`, data).then((r) => r.data),
  deleteTemplate: (id: number) => api.delete(`/projects/templates/${id}`).then((r) => r.data),
  saveAsTemplate: (projectId: number, data: { name: string; key?: string; description?: string }) =>
    api.post(`/projects/${projectId}/save-as-template`, data).then((r) => r.data),
  createFromTemplate: (client_id: number, template_key: string, start_date?: string, owner_id?: number) =>
    api.post<Project>("/projects/from-template", null, { params: { client_id, template_key, start_date, owner_id } }).then((r) => r.data),
  extractFromPdf: (file: File) => {
    const form = new FormData()
    form.append("file", file)
    return api.post<ProjectDraft>("/projects/extract-from-pdf", form).then((r) => r.data)
  },
  extractFromText: (file: File) => {
    const form = new FormData()
    form.append("file", file)
    return api.post<ProjectDraft>("/projects/extract-from-text", form).then((r) => r.data)
  },
  tasks: (id: number) => api.get<ProjectTasksResponse>(`/projects/${id}/tasks`).then((r) => r.data),
  monthlyCycle: (id: number, month?: string) =>
    api.get<ProjectMonthlyCycle>(`/projects/${id}/monthly-cycle`, { params: { month } }).then((r) => r.data),
  burndown: (id: number) => api.get(`/projects/${id}/burndown`).then((r) => r.data),
  createPhase: (project_id: number, data: PhaseCreateInput) =>
    api.post<ProjectPhase>(`/projects/${project_id}/phases`, data).then((r) => r.data),
  updatePhase: (phase_id: number, data: PhaseUpdateInput) =>
    api.put<ProjectPhase>(`/projects/phases/${phase_id}`, data).then((r) => r.data),
  deletePhase: (phase_id: number) => api.delete(`/projects/phases/${phase_id}`).then((r) => r.data),
  addPhaseTasks: (phase_id: number, data: { tasks: PhaseTaskSeed[]; distribute?: boolean }) =>
    api.post<PhaseTasksAddResult>(`/projects/phases/${phase_id}/tasks`, data).then((r) => r.data),
  /** "Pegar plan": todas las iniciativas, hitos y tareas en una sola transacción. */
  createPlan: (project_id: number, phases: PhaseCreateInput[]) =>
    api.post<RoadmapPlanResult>(`/projects/${project_id}/phases/plan`, { phases }).then((r) => r.data),
  distributePhase: (phase_id: number, include_scheduled = false) =>
    api.post<{ phase_id: number; scheduled: number; first_day: string | null; last_day: string | null }>(
      `/projects/phases/${phase_id}/distribute`, { include_scheduled },
    ).then((r) => r.data),
  roadmap: (date_from: string, date_to: string, assigned_to?: number | null) =>
    api.get<RoadmapItem[]>("/projects/phases/calendar", {
      params: { date_from, date_to, ...(assigned_to ? { assigned_to } : {}) },
    }).then((r) => r.data),
  spreadPreview: (project_id: number, params: { count: number; due_date: string; start_date?: string | null; owner_id?: number | null }) =>
    api.get<{ days: string[]; problem: string | null }>(`/projects/${project_id}/phases/spread-preview`, {
      params: {
        count: params.count, due_date: params.due_date,
        ...(params.start_date ? { start_date: params.start_date } : {}),
        ...(params.owner_id ? { owner_id: params.owner_id } : {}),
      },
    }).then((r) => r.data),
}

// Communications
export const communicationsApi = {
  list: (client_id: number) =>
    api.get<Communication[]>(`/clients/${client_id}/communications`).then((r) => r.data),
  create: (client_id: number, data: CommunicationCreate) =>
    api.post<Communication>(`/clients/${client_id}/communications`, data).then((r) => r.data),
  get: (id: number) => api.get<Communication>(`/communications/${id}`).then((r) => r.data),
  update: (id: number, data: Partial<CommunicationCreate>) =>
    api.put<Communication>(`/communications/${id}`, data).then((r) => r.data),
  delete: (id: number) => api.delete(`/communications/${id}`).then((r) => r.data),
  pendingFollowups: () =>
    api.get<Communication[]>("/communications/pending-followups").then((r) => r.data),
  draftEmail: (data: EmailDraftRequest) =>
    api.post<EmailDraftResponse>("/communications/draft-email", data).then((r) => r.data),
}

// PM Assistant
export const pmApi = {
  insights: (params?: { status?: string; priority?: string }) =>
    api.get<Insight[]>("/pm/insights", { params }).then((r) => r.data),
  generateInsights: () =>
    api.post<Insight[]>("/pm/generate-insights", {}, { timeout: 90_000 }).then((r) => r.data),
  dismissInsight: (id: number) =>
    api.put<Insight>(`/pm/insights/${id}/dismiss`).then((r) => r.data),
  actOnInsight: (id: number) =>
    api.put<Insight>(`/pm/insights/${id}/act`).then((r) => r.data),
  insightCount: () =>
    api.get<InsightCount>("/pm/insights/count").then((r) => r.data),
  dailyBriefing: (scope: "mine" | "team" = "mine") =>
    api.get<DailyBriefing>("/pm/daily-briefing", { params: { scope } }).then((r) => r.data),
  alertSettings: () =>
    api.get<AlertSettings>("/pm/settings/alerts").then((r) => r.data),
  updateAlertSettings: (data: AlertSettingsUpdate) =>
    api.put<AlertSettings>("/pm/settings/alerts", data).then((r) => r.data),
  shareBriefingToDiscord: (scope: "mine" | "team" = "mine", content?: string, date?: string) =>
    api.post<import("./types").DeliveryReceipt>("/pm/briefing/discord", content || date ? { content, date } : null, { params: { scope } }).then((r) => r.data),
}

// Service Templates
export const serviceTemplatesApi = {
  list: () => api.get<ServiceTemplate[]>("/service-templates").then((r) => r.data),
  get: (serviceType: string) =>
    api.get<ServiceTemplate>(`/service-templates/${serviceType}`).then((r) => r.data),
}

// Proposals
export const proposalsApi = {
  list: (params?: { client_id?: number; status?: string; lead_id?: number; service_type?: string }) =>
    api.get<Proposal[]>("/proposals", { params }).then((r) => r.data),
  get: (id: number) => api.get<Proposal>(`/proposals/${id}`).then((r) => r.data),
  create: (data: ProposalCreate) => api.post<Proposal>("/proposals", data).then((r) => r.data),
  update: (id: number, data: ProposalUpdate) =>
    api.put<Proposal>(`/proposals/${id}`, data).then((r) => r.data),
  delete: (id: number) => api.delete(`/proposals/${id}`).then((r) => r.data),
  changeStatus: (id: number, data: ProposalStatusUpdate) =>
    api.put<Proposal>(`/proposals/${id}/status`, data).then((r) => r.data),
  duplicate: (id: number) => api.post<Proposal>(`/proposals/${id}/duplicate`).then((r) => r.data),
  convert: (id: number) => api.post<Proposal>(`/proposals/${id}/convert`).then((r) => r.data),
  generate: (id: number) => api.post<Proposal>(`/proposals/${id}/generate`, {}, { timeout: 90_000 }).then((r) => r.data),
  pdf: (id: number) => api.get(`/proposals/${id}/pdf`, { responseType: "blob" }).then((r) => r.data),
  pdfUrl: (id: number) => `/api/proposals/${id}/pdf`,
  draftEmail: (id: number) =>
    api.post<{ subject: string; body: string; tone: string; suggested_followup: string | null }>(`/proposals/${id}/draft-email`).then((r) => r.data),
  saveInvestment: (id: number, data: Record<string, unknown>) =>
    api.post<Proposal>(`/proposals/${id}/save-investment`, data).then((r) => r.data),
}

// Investments
export const investmentsApi = {
  calculate: (data: InvestmentCalculateRequest) =>
    api.post<InvestmentCalculateResponse>("/investments/calculate", data).then((r) => r.data),
}

// Growth Operations
export const growthApi = {
  list: (params?: { status?: string; funnel_stage?: string; project_id?: number }) =>
    api.get<GrowthIdea[]>("/growth", { params }).then((r) => r.data),
  create: (data: GrowthIdeaCreate) =>
    api.post<GrowthIdea>("/growth", data).then((r) => r.data),
  update: (id: number, data: GrowthIdeaUpdate) =>
    api.put<GrowthIdea>(`/growth/${id}`, data).then((r) => r.data),
  delete: (id: number) =>
    api.delete(`/growth/${id}`).then((r) => r.data),
  convertToProject: (id: number, clientId: number) =>
    api.post<{ project_id: number; message: string }>(`/growth/${id}/convert-to-project`, null, { params: { client_id: clientId } }).then((r) => r.data),
  createTask: (id: number, clientId: number) =>
    api.post<{ task_id: number; message: string }>(`/growth/${id}/create-task`, null, { params: { client_id: clientId } }).then((r) => r.data),
}

// --- Finance APIs ---

export const financeIncomeApi = {
  list: (params?: { date_from?: string; date_to?: string; client_id?: number; type?: string; status?: string }) =>
    api.get<Income[]>("/finance/income", { params }).then((r) => r.data),
  get: (id: number) => api.get<Income>(`/finance/income/${id}`).then((r) => r.data),
  create: (data: IncomeCreate) => api.post<Income>("/finance/income", data).then((r) => r.data),
  update: (id: number, data: Partial<IncomeCreate>) =>
    api.put<Income>(`/finance/income/${id}`, data).then((r) => r.data),
  delete: (id: number) => api.delete(`/finance/income/${id}`).then((r) => r.data),
}

export const financeExpensesApi = {
  list: (params?: { date_from?: string; date_to?: string; category_id?: number; is_recurring?: boolean }) =>
    api.get<Expense[]>("/finance/expenses", { params }).then((r) => r.data),
  get: (id: number) => api.get<Expense>(`/finance/expenses/${id}`).then((r) => r.data),
  create: (data: ExpenseCreate) => api.post<Expense>("/finance/expenses", data).then((r) => r.data),
  update: (id: number, data: Partial<ExpenseCreate>) =>
    api.put<Expense>(`/finance/expenses/${id}`, data).then((r) => r.data),
  delete: (id: number) => api.delete(`/finance/expenses/${id}`).then((r) => r.data),
  generateRecurring: (year?: number, month?: number) =>
    api.post<{ created: number; skipped: number; month: string }>(
      "/finance/expenses/generate-recurring",
      null,
      { params: { year, month } }
    ).then((r) => r.data),
}

export const financeExpenseCategoriesApi = {
  list: () => api.get<ExpenseCategory[]>("/finance/expense-categories").then((r) => r.data),
  create: (data: ExpenseCategoryCreate) =>
    api.post<ExpenseCategory>("/finance/expense-categories", data).then((r) => r.data),
  update: (id: number, data: ExpenseCategoryCreate) =>
    api.put<ExpenseCategory>(`/finance/expense-categories/${id}`, data).then((r) => r.data),
  delete: (id: number) => api.delete(`/finance/expense-categories/${id}`).then((r) => r.data),
}

export const financeTaxesApi = {
  list: (params?: { year?: number; model?: string; period?: string; status?: string }) =>
    api.get<Tax[]>("/finance/taxes", { params }).then((r) => r.data),
  get: (id: number) => api.get<Tax>(`/finance/taxes/${id}`).then((r) => r.data),
  create: (data: TaxCreate) => api.post<Tax>("/finance/taxes", data).then((r) => r.data),
  update: (id: number, data: Partial<TaxCreate>) =>
    api.put<Tax>(`/finance/taxes/${id}`, data).then((r) => r.data),
  delete: (id: number) => api.delete(`/finance/taxes/${id}`).then((r) => r.data),
  calendar: (year: number) =>
    api.get("/finance/taxes/calendar", { params: { year } }).then((r) => r.data),
  summary: (year: number) =>
    api.get("/finance/taxes/summary/" + year).then((r) => r.data),
  calculate: (year: number) =>
    api.post(`/finance/taxes/calculate/${year}`).then((r) => r.data),
}

export const financeForecastsApi = {
  list: (params?: { year?: number }) =>
    api.get<Forecast[]>("/finance/forecasts", { params }).then((r) => r.data),
  get: (id: number) => api.get<Forecast>(`/finance/forecasts/${id}`).then((r) => r.data),
  create: (data: ForecastCreate) => api.post<Forecast>("/finance/forecasts", data).then((r) => r.data),
  update: (id: number, data: Partial<ForecastCreate>) =>
    api.put<Forecast>(`/finance/forecasts/${id}`, data).then((r) => r.data),
  delete: (id: number) => api.delete(`/finance/forecasts/${id}`).then((r) => r.data),
  generate: (months?: number) =>
    api.post("/finance/forecasts/generate", null, { params: months ? { months } : {} }).then((r) => r.data),
  runway: () => api.get<RunwayResponse>("/finance/forecasts/runway").then((r) => r.data),
  vsActual: (year: number) =>
    api.get<ForecastVsActual[]>("/finance/forecasts/vs-actual", { params: { year } }).then((r) => r.data),
}

export const financeAdvisorApi = {
  overview: () => api.get<AdvisorOverview>("/finance/advisor/overview").then((r) => r.data),
  insights: () => api.get<FinancialInsight[]>("/finance/advisor/insights").then((r) => r.data),
  markInsightRead: (id: number) => api.put(`/finance/advisor/insights/${id}/read`).then((r) => r.data),
  dismissInsight: (id: number) => api.put(`/finance/advisor/insights/${id}/dismiss`).then((r) => r.data),
  tasks: (params?: { status?: string }) =>
    api.get<AdvisorTask[]>("/finance/advisor/tasks", { params }).then((r) => r.data),
  createTask: (data: { source_key: string; title: string; description?: string; priority?: string; due_date?: string }) =>
    api.post<AdvisorTask>("/finance/advisor/tasks", data).then((r) => r.data),
  updateTask: (id: number, data: { status: string }) =>
    api.put(`/finance/advisor/tasks/${id}`, data).then((r) => r.data),
  deleteTask: (id: number) => api.delete(`/finance/advisor/tasks/${id}`).then((r) => r.data),
  aiBriefs: (limit?: number) =>
    api.get<AdvisorAiBrief[]>("/finance/advisor/ai-briefs", { params: limit ? { limit } : {} }).then((r) => r.data),
  generateBrief: (year: number, quarter: string) =>
    api.post<{ id: number; content: Record<string, unknown> }>("/finance/advisor/generate-brief", null, { params: { year, quarter }, timeout: 90_000 }).then((r) => r.data),
  generateInsights: () =>
    api.post<{ ok: boolean; insights_created: number; insights: { title: string; description: string; severity: string }[] }>("/finance/advisor/generate-insights", null, { timeout: 90_000 }).then((r) => r.data),
  monthlyClose: (params?: { year?: number; month?: number }) =>
    api.get<MonthlyClose>("/finance/advisor/monthly-close", { params }).then((r) => r.data),
  updateMonthlyClose: (data: Partial<MonthlyClose>, params?: { year?: number; month?: number }) =>
    api.put("/finance/advisor/monthly-close", data, { params }).then((r) => r.data),
}

export const financeSyncApi = {
  preview: (content: string, delimiter?: string) =>
    api.post<CsvPreviewResponse>("/finance/sync/preview", { content, delimiter }).then((r) => r.data),
  import: (data: CsvImportRequest) =>
    api.post<CsvImportResponse>("/finance/sync/import", data).then((r) => r.data),
  mappings: () => api.get<CsvMapping[]>("/finance/sync/mappings").then((r) => r.data),
  createMapping: (data: { name: string; target: string; mapping: Record<string, string>; delimiter?: string }) =>
    api.post<CsvMapping>("/finance/sync/mappings", data).then((r) => r.data),
  deleteMapping: (id: number) => api.delete(`/finance/sync/mappings/${id}`).then((r) => r.data),
  logs: () => api.get<SyncLog[]>("/finance/sync/logs").then((r) => r.data),
}

export const bankImportApi = {
  preview: (content: string) =>
    api.post<{ transactions: { row: number; date: string; description: string; amount: number; is_income: boolean }[]; total: number }>("/finance/bank-import/preview", { content }).then((r) => r.data),
  match: (content: string) =>
    api.post<{ transactions: { row: number; date: string; description: string; amount: number; is_income: boolean; match: { income_id: number; invoice_number: string | null; client_name: string | null; amount: number } | null; confidence: number }[]; total: number; matched: number }>("/finance/bank-import/match", { content }).then((r) => r.data),
  apply: (matches: { income_id: number }[]) =>
    api.post<{ ok: boolean; applied: number }>("/finance/bank-import/apply", { matches }).then((r) => r.data),
}

// --- Weekly Digests ---
export const digestsApi = {
  list: (params?: { client_id?: number; status?: string; cadence?: "weekly" | "monthly"; period_from?: string; period_to?: string; limit?: number; offset?: number }) =>
    api.get<Digest[]>("/digests", { params }).then((r) => r.data),
  get: (id: number) => api.get<Digest>(`/digests/${id}`).then((r) => r.data),
  recoverGeneration: (generationKey: string) => api.get<Digest>(`/digests/generation/${generationKey}`).then((r) => r.data),
  generate: (data: DigestGenerateRequest) =>
    api.post<Digest>("/digests/generate", data, { timeout: 90_000 }).then((r) => r.data),
  generateBatch: (params?: { period_start?: string; period_end?: string; tone?: string }) =>
    api.post<Digest[]>("/digests/generate-batch", null, { params, timeout: 90_000 }).then((r) => r.data),
  update: (id: number, data: DigestUpdateRequest) =>
    api.put<Digest>(`/digests/${id}`, data).then((r) => r.data),
  updateStatus: (id: number, status: string) =>
    api.patch<Digest>(`/digests/${id}/status`, { status }).then((r) => r.data),
  render: (id: number, format: "slack" | "email" | "email_plain" | "discord") =>
    api.get<DigestRenderResponse>(`/digests/${id}/render`, { params: { format } }).then((r) => r.data),
  /** El resumen guardado en PDF (A4), como lo recibe el cliente. */
  pdf: (id: number): Promise<PdfFile> =>
    api.get<Blob>(`/digests/${id}/pdf`, { responseType: "blob", timeout: 60_000 })
      .then((r) => ({ blob: r.data, filename: filenameFromDisposition(r.headers["content-disposition"], `informe-${id}.pdf`) })),
  delete: (id: number) => api.delete(`/digests/${id}`).then((r) => r.data),
}

// --- CRM Leads ---
export const leadsApi = {
  list: (params?: { status?: string; source?: string; assigned_to?: number; service_interest?: string }) =>
    api.get<Lead[]>("/leads", { params }).then((r) => r.data),
  get: (id: number) => api.get<LeadDetail>(`/leads/${id}`).then((r) => r.data),
  create: (data: LeadCreate) => api.post<Lead>("/leads", data).then((r) => r.data),
  update: (id: number, data: Partial<LeadCreate> & { status?: string; lost_reason?: string; last_contacted_at?: string }) =>
    api.put<Lead>(`/leads/${id}`, data).then((r) => r.data),
  delete: (id: number) => api.delete(`/leads/${id}`).then((r) => r.data),
  addActivity: (leadId: number, data: { activity_type: string; title: string; description?: string }) =>
    api.post<LeadActivity>(`/leads/${leadId}/activities`, data).then((r) => r.data),
  convert: (leadId: number) =>
    api.post<{ message: string; client_id: number; client_name: string }>(`/leads/${leadId}/convert`).then((r) => r.data),
  pipelineSummary: () =>
    api.get<PipelineSummary>("/leads/pipeline-summary").then((r) => r.data),
  reminders: () =>
    api.get<LeadReminder[]>("/leads/reminders").then((r) => r.data),
  /** Conversión entre etapas, días en cada una y tasa de cierre (últimos `days` días). */
  funnel: (days: number) => api.get<LeadFunnel>("/leads/funnel", { params: { days } }).then((r) => r.data),
  /** Seguimientos de lead hasta ese día (Mi agenda). */
  agenda: (date: string) => api.get<LeadReminder[]>("/leads/agenda", { params: { date } }).then((r) => r.data),
}

// --- Holded Integration ---
export const holdedApi = {
  // Sync
  syncContacts: () => api.post<HoldedSyncResult>("/holded/sync/contacts").then((r) => r.data),
  syncInvoices: () => api.post<HoldedSyncResult>("/holded/sync/invoices").then((r) => r.data),
  syncExpenses: () => api.post<HoldedSyncResult>("/holded/sync/expenses").then((r) => r.data),
  syncAll: () => api.post<HoldedSyncResult[]>("/holded/sync/all").then((r) => r.data),
  syncStatus: () => api.get<HoldedSyncStatus>("/holded/sync/status").then((r) => r.data),
  syncLogs: (limit = 20) => api.get<HoldedSyncLog[]>("/holded/sync/logs", { params: { limit } }).then((r) => r.data),
  // Data
  invoices: (params?: { client_id?: number; status?: string; date_from?: string; date_to?: string; page?: number; page_size?: number }) =>
    api.get<PaginatedResponse<HoldedInvoice>>("/holded/invoices", { params }).then((r) => r.data),
  invoicePdf: (holdedId: string) =>
    api.get(`/holded/invoices/${holdedId}/pdf`, { responseType: "blob" }).then((r) => r.data),
  expenses: (params?: { category?: string; date_from?: string; date_to?: string; page?: number; page_size?: number }) =>
    api.get<PaginatedResponse<HoldedExpense>>("/holded/expenses", { params }).then((r) => r.data),
  dashboard: () => api.get<HoldedDashboard>("/holded/dashboard").then((r) => r.data),
  // Config
  config: () => api.get<HoldedConfig>("/holded/config").then((r) => r.data),
  testConnection: () => api.post<HoldedTestConnection>("/holded/test-connection").then((r) => r.data),
  // Client invoices
  clientInvoices: (clientId: number) =>
    api.get<HoldedInvoice[]>(`/holded/clients/${clientId}/invoices`).then((r) => r.data),
}

// --- Daily Updates ---
export const dailysApi = {
  list: (params?: { user_id?: number; date_from?: string; date_to?: string; limit?: number }) =>
    api.get<DailyUpdate[]>("/dailys", { params }).then((r) => r.data),
  get: (id: number) => api.get<DailyUpdate>(`/dailys/${id}`).then((r) => r.data),
  submit: (data: DailySubmitRequest) =>
    api.post<DailyUpdate>("/dailys", data).then((r) => r.data),
  forDate: (date: string) => api.get<DailyUpdate | null>("/dailys/for-date", { params: { date } }).then((r) => r.data),
  reparse: (id: number, revision: number) =>
    api.post<DailyUpdate>(`/dailys/${id}/reparse`, { revision }, { timeout: 90_000 }).then((r) => r.data),
  previewDiscord: (id: number) =>
    api.get<{ revision: number; content: string }>(`/dailys/${id}/preview`).then((r) => r.data),
  sendDiscord: (id: number, data?: { revision: number; content: string }) =>
    api.post<DailyDiscordResponse>(`/dailys/${id}/send-discord`, data).then((r) => r.data),
  edit: (id: number, data: { raw_text?: string; parsed_data?: DailyUpdate["parsed_data"]; revision: number; source_fact_keys?: string[] }) =>
    api.put<DailyUpdate>(`/dailys/${id}`, data).then((r) => r.data),
  delete: (id: number, revision: number) => api.delete(`/dailys/${id}`, { params: { revision } }).then((r) => r.data),
  prefill: (date: string) => api.get<DailyPrefill>("/dailys/prefill", { params: { date } }).then((r) => r.data),
}

export const deliveriesApi = {
  get: (id: string) => api.get<import("./types").DeliveryReceipt>(`/deliveries/${encodeURIComponent(id)}`).then((r) => r.data),
  list: (source_kind: "daily" | "digest" | "communication", source_id: number) =>
    api.get<import("./types").DeliveryReceipt[]>("/deliveries", { params: { source_kind, source_id } }).then((r) => r.data),
  retry: (id: string) => api.post<import("./types").DeliveryReceipt>(`/deliveries/${id}/retry`).then((r) => r.data),
  cancel: (id: string) => api.post<import("./types").DeliveryReceipt>(`/deliveries/${id}/cancel`).then((r) => r.data),
  resend: (id: string, reviewKey: string) =>
    api.post<import("./types").DeliveryReceipt>(`/deliveries/${id}/resend`, { reviewed: true, review_key: reviewKey }).then((r) => r.data),
  listManual: (kind: "pm_briefing" | "weekly_report" | "daily_summary" | "custom" | "connection_test", scope?: "mine" | "team") =>
    api.get<import("./types").DeliveryReceipt[]>("/deliveries/manual", { params: { kind, ...(scope ? { scope } : {}) } }).then((r) => r.data),
}

export const financeExportApi = {
  income: (params?: { year?: number; month?: number }) =>
    api.get("/finance/export/income", { params, responseType: "blob" }).then((r) => r.data),
  expenses: (params?: { year?: number; month?: number }) =>
    api.get("/finance/export/expenses", { params, responseType: "blob" }).then((r) => r.data),
  taxes: (params?: { year?: number }) =>
    api.get("/finance/export/taxes", { params, responseType: "blob" }).then((r) => r.data),
}

// --- Client Contacts ---
export const contactsApi = {
  list: (clientId: number) =>
    api.get<ClientContact[]>(`/clients/${clientId}/contacts`).then((r) => r.data),
  create: (clientId: number, data: ClientContactCreate) =>
    api.post<ClientContact>(`/clients/${clientId}/contacts`, data).then((r) => r.data),
  update: (clientId: number, contactId: number, data: Partial<ClientContactCreate>) =>
    api.put<ClientContact>(`/clients/${clientId}/contacts/${contactId}`, data).then((r) => r.data),
  delete: (clientId: number, contactId: number) =>
    api.delete(`/clients/${clientId}/contacts/${contactId}`).then((r) => r.data),
}

// --- Client Dashboard ---
export const clientDashboardApi = {
  get: (clientId: number) =>
    api.get<ClientDashboard>(`/clients/${clientId}/dashboard`).then((r) => r.data),
}

// --- Estado del cliente (cartera) ---
export const clientStatusApi = {
  get: (clientId: number) =>
    api.get<ClientStatusRow>(`/clients/${clientId}/status`).then((r) => r.data),
  portfolio: (cohort: ClientCohort = "external") =>
    api.get<ClientStatusRow[]>("/clients/portfolio", { params: { cohort } }).then((r) => r.data),
  /** Tráfico de Google de cada cliente activo (panel de clientes). */
  searchPanel: (cohort: ClientCohort, days: ClientPanelDays) =>
    api.get<ClientSearchPanel>("/clients/search-panel", { params: { cohort, days } }).then((r) => r.data),
}

// --- Métricas (estilo Site Kit): lo importado + GA4 en vivo + PageSpeed ---
export const clientMetricsApi = {
  summary: (clientId: number, params: MetricsQuery) =>
    api.get<ClientMetricsSummary>(`/clients/${clientId}/metrics`, { params }).then((r) => r.data),
  /** Canales, landings y ecommerce de GA4 en vivo (cuota de Google: sólo al abrir la pestaña). */
  analytics: (clientId: number, params: MetricsQuery) =>
    api.get<ClientMetricsLive>(`/clients/${clientId}/metrics/analytics`, { params }).then((r) => r.data),
  /** Una medición de PageSpeed (~20 s); `refresh` salta la caché de 6 h. */
  pagespeed: (clientId: number, body: { strategy: "mobile" | "desktop"; refresh?: boolean }) =>
    api.post<PageSpeedResult>(`/clients/${clientId}/metrics/pagespeed`, body, { timeout: 120_000 }).then((r) => r.data),
}

// --- Control SEO (Search Console por consulta y página; no va a la IA) ---
export const clientSeoApi = {
  get: (clientId: number, days: SeoWindowDays) =>
    api.get<ClientSeoSummary>(`/clients/${clientId}/seo`, { params: { days } }).then((r) => r.data),
  queries: (clientId: number, params: SeoMoversParams) =>
    api.get<SeoMoversResponse<SeoQueryRow>>(`/clients/${clientId}/seo/queries`, { params }).then((r) => r.data),
  pages: (clientId: number, params: SeoMoversParams) =>
    api.get<SeoMoversResponse<SeoPageRow>>(`/clients/${clientId}/seo/pages`, { params }).then((r) => r.data),
  queryHistory: (clientId: number, query: string) =>
    api.get<SeoQueryHistory>(`/clients/${clientId}/seo/queries/history`, { params: { query } }).then((r) => r.data),
  groups: (clientId: number, days: SeoWindowDays) =>
    api.get<SeoGroupsResponse>(`/clients/${clientId}/seo/groups`, { params: { days } }).then((r) => r.data),
  /** Prueba grupos sin guardarlos (sólo lee). */
  previewGroups: (clientId: number, groups: SeoPageGroup[]) =>
    api.post<SeoGroupsResponse>(`/clients/${clientId}/seo/groups/preview`, { groups }).then((r) => r.data),
  /** Leads por landing (GA4) de los últimos 28 días frente a los 28 anteriores. */
  leads: (clientId: number) =>
    api.get<ClientLeads>(`/clients/${clientId}/leads`).then((r) => r.data),
  /** Notas, actualizaciones de Google, cambios críticos de la web y tareas publicadas. */
  annotations: (clientId: number, from: string, to: string) =>
    api.get<SeoAnnotations>(`/clients/${clientId}/seo/annotations`, { params: { from, to } }).then((r) => r.data),
  createAnnotation: (clientId: number, data: SeoNoteInput) =>
    api.post<{ id: number; date: string; text: string }>(`/clients/${clientId}/seo/annotations`, data).then((r) => r.data),
  updateAnnotation: (clientId: number, annotationId: number, data: Partial<SeoNoteInput>) =>
    api.patch(`/clients/${clientId}/seo/annotations/${annotationId}`, data).then((r) => r.data),
  /** Cronograma de causas: clics diarios y lo que pasó en las mismas fechas. */
  timeline: (clientId: number, params: { months?: number; from?: string; to?: string }) =>
    api.get<SeoTimeline>(`/clients/${clientId}/seo/timeline`, { params }).then((r) => r.data),
  deleteAnnotation: (clientId: number, annotationId: number) =>
    api.delete(`/clients/${clientId}/seo/annotations/${annotationId}`).then(() => undefined),
  /** Antes y después de una fecha: la web, una página o un grupo de URL. */
  impact: (clientId: number, params: { date: string; days?: number; page?: string; group?: string }) =>
    api.get<SeoImpact>(`/clients/${clientId}/seo/impact`, { params }).then((r) => r.data),
  decay: (clientId: number) =>
    api.get<SeoDecay>(`/clients/${clientId}/seo/decay`).then((r) => r.data),
}

// Engine v1: cada llamada que va a Engine tiene 15 s por petición en el servidor;
// enlazar y crear encadenan varias (soltar el enlace anterior, enlazar y la
// primera foto), así que el navegador espera más.
const ENGINE_TIMEOUT_MS = 90_000

export const engineApi = {
  /** Clientes de Engine para el selector (escritura de Clientes). */
  listClients: () =>
    api.get<{ clients: EngineClientOption[] }>("/engine-v1/clients", { timeout: ENGINE_TIMEOUT_MS }).then((r) => r.data.clients),
  /** Enlace y última foto guardada; no llama a Engine. */
  view: (clientId: number) => api.get<ClientEngineView>(`/clients/${clientId}/engine`).then((r) => r.data),
  link: (clientId: number, engineClientId: string) =>
    api.put<ClientEngineView>(`/clients/${clientId}/engine/link`, { engine_client_id: engineClientId }, { timeout: ENGINE_TIMEOUT_MS })
      .then((r) => r.data),
  create: (clientId: number, domain: string | null) =>
    api.post<ClientEngineView>(`/clients/${clientId}/engine`, { domain }, { timeout: ENGINE_TIMEOUT_MS }).then((r) => r.data),
  unlink: (clientId: number) =>
    api.delete<ClientEngineView>(`/clients/${clientId}/engine/link`, { timeout: ENGINE_TIMEOUT_MS }).then((r) => r.data),
  refresh: (clientId: number) =>
    api.post<ClientEngineView>(`/clients/${clientId}/engine/refresh`, undefined, { timeout: ENGINE_TIMEOUT_MS }).then((r) => r.data),
}

// Bing Webmaster Tools del cliente: conexión (admin) y comprobación en vivo.
export const clientBingApi = {
  connection: (clientId: number) =>
    api.get<ClientBingConnection>(`/clients/${clientId}/bing/connection`).then((r) => r.data),
  /** Sitios verificados de la cuenta de esa clave, sin guardar nada. */
  sites: (clientId: number, apiKey: string) =>
    api.post<BingAccountSites>(`/clients/${clientId}/bing/connection/sites`, { api_key: apiKey }).then((r) => r.data),
  connect: (clientId: number, apiKey: string, siteUrl: string) =>
    api.put<ClientBingConnection>(`/clients/${clientId}/bing/connection`, { api_key: apiKey, site_url: siteUrl })
      .then((r) => r.data),
  disconnect: (clientId: number) =>
    api.delete<ClientBingConnection>(`/clients/${clientId}/bing/connection`).then((r) => r.data),
  /** Hasta 26 llamadas a Bing (4 a la vez): más margen que el resto. */
  check: (clientId: number) =>
    api.post<BingCheckResult>(`/clients/${clientId}/bing/check`, undefined, { timeout: 120_000 }).then((r) => r.data),
  pageQueries: (clientId: number, url: string) =>
    api.post<BingPageQueries>(`/clients/${clientId}/bing/page-queries`, { url }).then((r) => r.data),
}

// --- Capacity Planning ---
export const capacityApi = {
  get: () =>
    api.get<CapacityMember[]>("/dashboard/capacity").then((r) => r.data),
  detail: () =>
    api.get<CapacityMemberDetail[]>("/dashboard/capacity/detail").then((r) => r.data),
}

// --- Client Activity Timeline ---
export const clientActivityApi = {
  list: (clientId: number, limit = 50) =>
    api.get<ActivityEvent[]>(`/clients/${clientId}/activity`, { params: { limit } }).then((r) => r.data),
}

export const notificationsApi = {
  list: (params?: { limit?: number; offset?: number; unread_only?: boolean }) =>
    api.get<NotificationItem[]>("/notifications", { params }).then((r) => r.data),
  unreadCount: () =>
    api.get<{ count: number }>("/notifications/unread-count").then((r) => r.data),
  markRead: (id: number) =>
    api.put(`/notifications/${id}/read`).then((r) => r.data),
  markAllRead: () =>
    api.put("/notifications/read-all").then((r) => r.data),
  generateChecks: () =>
    api.post<{ created: number }>("/notifications/generate-checks").then((r) => r.data),
}

// --- Undo (journal de cambios) ---
export const changesApi = {
  recent: (limit = 5) =>
    api.get<ChangeEntry[]>("/changes/recent", { params: { limit } }).then((r) => r.data),
  undo: (id: number) =>
    api.post<UndoResult>(`/changes/${id}/undo`).then((r) => r.data),
}

export const commandsApi = {
  get: (id: string) =>
    api.get<CommandReceipt>(`/commands/${id}`).then((r) => r.data),
  create: (data: { request_key: string; text: string; channel: "app" | "extension"; context?: CommandContext }) =>
    api.post<CommandReceipt>("/commands", data).then((r) => r.data),
  resolve: (id: string, data: { request_key: string; revision: number; answers: Array<{ field: string; choice_id?: string; value?: string | number }> }) =>
    api.post<CommandReceipt>(`/commands/${id}/resolve`, data).then((r) => r.data),
  execute: (id: string, data: { request_key: string; revision: number }) =>
    api.post<CommandReceipt>(`/commands/${id}/execute`, data).then((r) => r.data),
  query: (id: string, page: number, pageSize = 25) =>
    api.get<NonNullable<NonNullable<CommandReceipt["result"]>["query"]>>(`/commands/${id}/query`, { params: { page, page_size: pageSize } }).then((r) => r.data),
  list: (page = 1, pageSize = 5) =>
    api.get<{ items: CommandReceipt[]; total: number; page: number; page_size: number; has_more: boolean }>("/commands", { params: { page, page_size: pageSize } }).then((r) => r.data),
}

export const operationalUsageApi = {
  get: (days = 30) =>
    api.get<OperationalUsage>("/admin/usage/operational", { params: { days } }).then((response) => response.data),
  origins: (days = 30) =>
    api.get<Array<{ origin: "web" | "extension" | "unknown"; hits: number }>>("/admin/usage/origins", { params: { days } }).then((response) => response.data),
}

// --- Global Search ---
export const searchApi = {
  search: (q: string) =>
    api.get<SearchResults>("/search", { params: { q } }).then((r) => r.data),
}

// ── Inbox Quick Capture ────────────────────────────────────

// Sugerencias o fallos de la app (los admins ven todas; el resto, las suyas)
export type SuggestionStatus = "open" | "done" | "all"

export const suggestionsApi = {
  list: (status: SuggestionStatus) =>
    api.get<AppSuggestion[]>("/suggestions", { params: { status } }).then((r) => r.data),
  create: (data: { text: string; page_path?: string }) =>
    api.post<AppSuggestion>("/suggestions", data).then((r) => r.data),
  update: (id: number, data: { done: boolean }) =>
    api.patch<AppSuggestion>(`/suggestions/${id}`, data).then((r) => r.data),
  send: (text: string, pagePath: string, files: File[], requestId: string) => {
    const form = new FormData()
    form.append("text", text)
    form.append("page_path", pagePath)
    form.append("request_id", requestId)
    files.forEach((file) => form.append("files", file))
    return api.post<AppSuggestion>("/suggestions/with-files", form).then((r) => r.data)
  },
  /** Ruta de la imagen para `<img src>` (misma sesión por cookie). */
  imageUrl: (id: number, imageId: number) => `/api/suggestions/${id}/images/${imageId}`,
}

export const inboxApi = {
  list: (params?: { status?: string; limit?: number; offset?: number }) =>
    api.get<InboxNote[]>("/inbox", { params }).then((r) => r.data),
  count: () =>
    api.get<{ count: number }>("/inbox/count").then((r) => r.data),
  create: (data: InboxNoteCreate) =>
    api.post<InboxNote>("/inbox", data).then((r) => r.data),
  update: (id: number, data: InboxNoteUpdate) =>
    api.put<InboxNote>(`/inbox/${id}`, data).then((r) => r.data),
  delete: (id: number) =>
    api.delete(`/inbox/${id}`).then((r) => r.data),
  classify: (id: number) =>
    api.post<InboxNote>(`/inbox/${id}/classify`).then((r) => r.data),
  convertToTask: (id: number, data?: { title?: string; project_id?: number; client_id?: number; priority?: string; assigned_to?: number }) =>
    api.post<{ ok: boolean; task_id: number; note: InboxNote }>(`/inbox/${id}/convert-to-task`, data).then((r) => r.data),
  dismiss: (id: number) =>
    api.post<InboxNote>(`/inbox/${id}/dismiss`).then((r) => r.data),
  suggest: (id: number) =>
    api.post<InboxNote>(`/inbox/${id}/suggest`).then((r) => r.data),
  /** La nota pasa al Pipeline como lead "Nuevo" a nombre de quien la anotó. */
  toLead: (id: number) => api.post<InboxNote>(`/inbox/${id}/lead`).then((r) => r.data),
  uploadAttachment: (noteId: number, file: File, onUploadProgress?: UploadProgressHandler) => {
    const fd = new FormData()
    fd.append("file", file)
    return api.post<{ id: number; name: string; mime_type: string; size_bytes: number }>(`/inbox/${noteId}/attachments`, fd, {
      onUploadProgress,
      timeout: UPLOAD_TIMEOUT_MS,
    }).then((r) => r.data)
  },
  deleteAttachment: (noteId: number, attachmentId: number) =>
    api.delete(`/inbox/${noteId}/attachments/${attachmentId}`).then((r) => r.data),
}

// ── Google Calendar ───────────────────────────────────────
export interface NextMeetingResponse {
  meeting: { id: number; title: string; date: string; time: string; source: "manual" | "google" } | null
  timezone: string
  connection_status: "connected" | "disconnected" | "reconnect_required"
  last_synced_at: string | null
}

export const calendarApi = {
  nextMeeting: () => api.get<NextMeetingResponse>("/calendar/next-meeting").then((r) => r.data),
  getAuthUrl: () =>
    api.get<{ url: string }>("/calendar/auth-url").then((r) => r.data),
  getStatus: () =>
    api.get<{ connected: boolean; connection_status: "connected" | "disconnected" | "reconnect_required"; calendar_id: string | null; last_synced_at: string | null; meeting_alerts: { minutes_before: number; discord_dm: boolean; extension: boolean } | null; blocks_calendar: boolean }>("/calendar/status").then((r) => r.data),
  /** Con ``deleteBlocksCalendar`` borra antes el calendario "The Agency" de su Google. */
  disconnect: (deleteBlocksCalendar = false) =>
    api.post<{ ok: boolean; google_revoked: boolean; events_deleted: number; blocks_calendar_deleted: boolean }>("/calendar/disconnect", { delete_blocks_calendar: deleteBlocksCalendar }).then((r) => r.data),
  /** Permiso para publicar los bloques de trabajo en un calendario propio, "The Agency". */
  getBlocksAuthUrl: () =>
    api.get<{ url: string }>("/calendar/blocks/auth-url").then((r) => r.data),
  disableBlocks: (deleteCalendar: boolean) =>
    api.post<{ ok: boolean; calendar_deleted: boolean }>("/calendar/blocks/disable", { delete_calendar: deleteCalendar }).then((r) => r.data),
  updateAlerts: (data: { minutes_before: number; discord_dm: boolean; extension: boolean }) =>
    api.put("/calendar/alerts", data).then((r) => r.data),
  sync: () =>
    api.post<{ ok: boolean; events_synced: number }>("/calendar/sync").then((r) => r.data),
  upcoming: (minutes: number = 60) =>
    api.get<{ id: number; title: string; start_time: string; minutes_until: number }[]>(`/calendar/upcoming?minutes=${minutes}`).then((r) => r.data),
  /** Reuniones guardadas entre dos días (hora civil de la agencia). */
  events: (dateFrom: string, dateTo: string) =>
    api.get<CalendarEvent[]>("/calendar/events", { params: { date_from: dateFrom, date_to: dateTo } }).then((r) => r.data),
}

export interface CalendarEvent {
  id: number
  title: string
  start_time: string
  end_time: string | null
  is_all_day: boolean
  source: string
}

/** Bloque de trabajo con hora (Mi agenda). Horas civiles sin zona: "2026-10-28T10:00". */
export interface TimeBlock {
  id: number
  task_id: number
  starts_at: string
  ends_at: string
  task_title: string
  task_status: string
  task_estimated_minutes: number | null
  client_name: string | null
}

export const timeBlocksApi = {
  list: (dateFrom: string, dateTo: string) =>
    api.get<TimeBlock[]>("/time-blocks", { params: { date_from: dateFrom, date_to: dateTo } }).then((r) => r.data),
  create: (data: { task_id: number; starts_at: string; ends_at: string }) =>
    api.post<TimeBlock>("/time-blocks", data).then((r) => r.data),
  update: (id: number, data: { starts_at: string; ends_at: string }) =>
    api.patch<TimeBlock>(`/time-blocks/${id}`, data).then((r) => r.data),
  delete: (id: number) => api.delete(`/time-blocks/${id}`).then((r) => r.data),
}

// ── Search Console ──────────────────────────────────────────

export interface GscSiteStatus {
  site_url: string
  clients: { id: number; name: string }[]
  backfilled: boolean
  last_data_date: string | null
  last_synced_at: string | null
  error_code: string | null
  /** Cuenta de Google con la que se importa (la que ve la propiedad). */
  google_email: string | null
  /** Detalle por consulta y página (120 días, job `gsc_detail`); null si aún no ha pasado. */
  detail: {
    backfilled_at: string | null
    last_data_date: string | null
    error_code: string | null
    query_rows: number | null
    page_rows: number | null
  } | null
}

export interface GscConnectionStatus {
  id: number
  status: "connected" | "reconnect_required"
  google_email: string | null
  connected_by: string | null
  connected_at: string
}

export interface GscStatus {
  configured: boolean
  connections: GscConnectionStatus[]
  sites: GscSiteStatus[]
}

// --- Webs: disponibilidad (monitor de caídas) ---
export const webApi = {
  overview: () => api.get<UptimeOverview>("/web/uptime").then((r) => r.data),
  targets: (clientId: number) =>
    api.get<ClientUptimeTargets>(`/clients/${clientId}/web/uptime-targets`).then((r) => r.data),
  createTarget: (clientId: number, data: { url: string; label?: string | null }) =>
    api.post<UptimeTarget>(`/clients/${clientId}/web/uptime-targets`, data).then((r) => r.data),
  updateTarget: (clientId: number, targetId: number, data: { url?: string; label?: string | null; is_active?: boolean }) =>
    api.patch<UptimeTarget>(`/clients/${clientId}/web/uptime-targets/${targetId}`, data).then((r) => r.data),
  deleteTarget: (clientId: number, targetId: number) =>
    api.delete(`/clients/${clientId}/web/uptime-targets/${targetId}`).then(() => undefined),
  probe: (targetId: number) =>
    api.post<UptimeProbeResult>(`/web/uptime-targets/${targetId}/probe`, undefined, { timeout: 30_000 }).then((r) => r.data),
  history: (targetId: number, days = 30) =>
    api.get<UptimeHistory>(`/web/uptime-targets/${targetId}/history`, { params: { days } }).then((r) => r.data),
  slack: (clientId: number) =>
    api.get<ClientSlackSettings>(`/clients/${clientId}/web/settings/slack`).then((r) => r.data),
  saveSlack: (clientId: number, data: ClientSlackSettingsInput) =>
    api.put<ClientSlackSettings>(`/clients/${clientId}/web/settings/slack`, data).then((r) => r.data),
  removeSlack: (clientId: number) =>
    api.delete<ClientSlackSettings>(`/clients/${clientId}/web/settings/slack`).then((r) => r.data),
  testSlack: (clientId: number) =>
    api.post<{ ok: boolean; revoked: boolean; error: string | null }>(`/clients/${clientId}/web/settings/slack/test`)
      .then((r) => r.data),
  // Dominio, certificado, robots.txt y sitemap (job diario `web_health`).
  health: (clientId: number) =>
    api.get<ClientWebHealth>(`/clients/${clientId}/web/health`).then((r) => r.data),
  reviewRobots: (clientId: number, origin: string) =>
    api.post<{ ok: boolean }>(`/clients/${clientId}/web/robots/review`, { origin }).then((r) => r.data),
}

// --- Webs: cambios (URLs vigiladas, barridos y ajustes) ---
// "Comprobar" no corre nada en la petición: deja la marca y el job web_sweep la
// recoge en menos de un minuto (si está encendido: `enabled` lo dice).
export const webWatchesApi = {
  list: (clientId: number, params: { include_archived?: boolean; q?: string } = {}) =>
    api.get<ClientWebWatches>(`/clients/${clientId}/web/watches`, { params }).then((r) => r.data),
  create: (clientId: number, data: WebWatchInput) =>
    api.post<WebWatch>(`/clients/${clientId}/web/watches`, data).then((r) => r.data),
  bulk: (clientId: number, data: { urls: string[]; source?: "bulk" | "csv" }) =>
    api.post<WebBulkResult>(`/clients/${clientId}/web/watches/bulk`, data).then((r) => r.data),
  // El backend se da 60 s para leer el sitemap (índices anidados incluidos).
  importSitemap: (clientId: number, data: { sitemap_url: string; include?: string | null; exclude?: string | null; limit?: number }) =>
    api.post<WebBulkResult>(`/clients/${clientId}/web/watches/import-sitemap`, data, { timeout: 75_000 }).then((r) => r.data),
  get: (watchId: string) => api.get<WebWatchDetail>(`/web/watches/${watchId}`).then((r) => r.data),
  update: (watchId: string, data: WebWatchUpdate) =>
    api.patch<WebWatch>(`/web/watches/${watchId}`, data).then((r) => r.data),
  archive: (watchId: string) => api.post<WebWatch>(`/web/watches/${watchId}/archive`).then((r) => r.data),
  restore: (watchId: string) => api.post<WebWatch>(`/web/watches/${watchId}/restore`).then((r) => r.data),
  check: (watchId: string) => api.post<WebCheckAccepted>(`/web/watches/${watchId}/check`).then((r) => r.data),
  checkAll: (clientId: number) =>
    api.post<WebCheckAccepted>(`/clients/${clientId}/web/watches/check-all`).then((r) => r.data),
  progress: (clientId: number) =>
    api.get<WebCheckProgress>(`/clients/${clientId}/web/watches/progress`).then((r) => r.data),
  // Una petición a la web del cliente (20 s como mucho en el servidor).
  preview: (watchId: string, data: WebWatchPreviewInput) =>
    api.post<WebWatchPreview>(`/web/watches/${watchId}/preview`, data, { timeout: 35_000 }).then((r) => r.data),
  history: (watchId: string, limit = 20) =>
    api.get<{ snapshots: WebSnapshotRow[] }>(`/web/watches/${watchId}/history`, { params: { limit } }).then((r) => r.data),
  runs: (clientId: number, limit = 10) =>
    api.get<{ runs: WebSweepRun[] }>(`/clients/${clientId}/web/runs`, { params: { limit } }).then((r) => r.data),
  runErrors: (runId: string) =>
    api.get<{ run: WebSweepRun; errors: WebRunError[] }>(`/web/runs/${runId}/errors`).then((r) => r.data),
  settings: (clientId: number) =>
    api.get<WebChangeSettings>(`/clients/${clientId}/web/settings/changes`).then((r) => r.data),
  setChangesEnabled: (clientId: number, enabled: boolean) =>
    api.put<WebChangeSettings>(`/clients/${clientId}/web/settings/changes-enabled`, { enabled }).then((r) => r.data),
  saveCapture: (clientId: number, data: WebCaptureSettingsInput) =>
    api.put<WebChangeSettings>(`/clients/${clientId}/web/settings/capture`, data).then((r) => r.data),
  saveCalendar: (clientId: number, data: WebCalendarSettingsInput) =>
    api.put<WebChangeSettings>(`/clients/${clientId}/web/settings/calendar`, data).then((r) => r.data),
  holidays: (year: number) =>
    api.get<{ year: number; holidays: string[] }>("/web/settings/holidays", { params: { anio: year } }).then((r) => r.data),
}

export const webChangesApi = {
  list: (filters: WebChangeFilters = {}) =>
    api.get<WebChangeList>("/web/changes", { params: filters }).then((r) => r.data),
  get: (changeId: string) => api.get<WebChangeDetail>(`/web/changes/${changeId}`).then((r) => r.data),
  diff: (changeId: string) => api.get<WebTextDiff>(`/web/changes/${changeId}/diff`).then((r) => r.data),
  htmlDiff: (changeId: string) => api.get<WebHtmlDiff>(`/web/changes/${changeId}/html-diff`).then((r) => r.data),
  ack: (changeId: string, note: string | null = null) =>
    api.post<WebChange>(`/web/changes/${changeId}/ack`, { note }).then((r) => r.data),
  ackAll: (data: { client_id?: number | null; severity?: WebSeverity | null }) =>
    api.post<{ acknowledged: number }>("/web/changes/ack-all", data).then((r) => r.data),
}

export interface Ga4PropertyStatus {
  property_id: string
  clients: { id: number; name: string }[]
  last_data_date: string | null
  last_synced_at: string | null
  error_code: string | null
  google_email: string | null
}

/** Versión de la extensión que se descarga ahora, cuándo salió y qué trae. */
export interface ExtensionInfo {
  version: string
  filename: string
  download_url: string
  /** AAAA-MM-DD; null si la versión no tiene novedades apuntadas. */
  released_on: string | null
  /** Esta versión y las dos anteriores, la más reciente primero. */
  releases: { version: string; date: string; changes: string[] }[]
}

export const extensionApi = {
  info: () => api.get<ExtensionInfo>("/extension").then((r) => r.data),
}

export const ga4Api = {
  getStatus: () => api.get<{ configured: boolean; properties: Ga4PropertyStatus[] }>("/ga4/status").then((r) => r.data),
  sync: () => api.post<{ status: string; synced: number; failed: number }>("/ga4/sync").then((r) => r.data),
}

export const gscApi = {
  getStatus: () => api.get<GscStatus>("/gsc/status").then((r) => r.data),
  getAuthUrl: () => api.get<{ url: string }>("/gsc/auth-url").then((r) => r.data),
  disconnect: (connectionId: number, purgeData = false) =>
    api.post<{ status: string; google_revoked: boolean; revoke_skipped?: string | null; purged: { gsc_sites: number; gsc_rows: number; gsc_query_rows: number; gsc_page_rows: number; ga4_properties: number; ga4_rows: number } | null }>(
      `/gsc/connections/${connectionId}/disconnect`, { purge_data: purgeData },
    ).then((r) => r.data),
  listSites: () => api.get<{ sites: { site_url: string; permission: string | null; google_email: string | null }[] }>("/gsc/sites").then((r) => r.data),
  sync: () => api.post<{ status: string; synced: number; failed: number }>("/gsc/sync").then((r) => r.data),
}

// ── Google Business Profile ───────────────────────────────

export const gbpApi = {
  getStatus: () => api.get<GbpStatus>("/gbp/status").then((r) => r.data),
  getAuthUrl: () => api.get<{ url: string }>("/gbp/auth-url").then((r) => r.data),
  disconnect: (connectionId: number, purgeData = false) =>
    api.post<GbpDisconnectResult>(`/gbp/connections/${connectionId}/disconnect`, { purge_data: purgeData })
      .then((r) => r.data),
  sync: () => api.post<{ status: string; synced: number; failed: number }>("/gbp/sync").then((r) => r.data),
  clientView: (clientId: number) => api.get<ClientGbpView>(`/clients/${clientId}/gbp`).then((r) => r.data),
  candidates: (clientId: number) =>
    api.get<{ locations: GbpCandidate[] }>(`/clients/${clientId}/gbp/candidates`).then((r) => r.data),
  link: (clientId: number, locationName: string) =>
    api.post<ClientGbpView>(`/clients/${clientId}/gbp/locations`, { location_name: locationName }).then((r) => r.data),
  unlink: (clientId: number, locationName: string) =>
    api.delete<ClientGbpView>(`/clients/${clientId}/gbp/locations/${locationName.replace(/^locations\//, "")}`)
      .then((r) => r.data),
}

// ── Festivos ─────────────────────────────────────────────

export interface CompanyHolidayResponse {
  id: number
  date: string
  name: string
  country: string
  region: string | null
  locality: string | null
}

export const holidaysApi = {
  list: (year?: number, region?: string) =>
    api.get<CompanyHolidayResponse[]>("/holidays", {
      params: { ...(year ? { year } : {}), ...(region ? { region } : {}) },
    }).then((r) => r.data),
  create: (data: { date: string; name: string; country?: string; region?: string | null; locality?: string | null }) =>
    api.post<CompanyHolidayResponse>("/holidays", data).then((r) => r.data),
  delete: (id: number) =>
    api.delete(`/holidays/${id}`).then((r) => r.data),
}

export const jobRuntimeApi = {
  list: () => api.get<JobRuntimeResponse>("/admin/job-runtime").then((r) => r.data),
}
