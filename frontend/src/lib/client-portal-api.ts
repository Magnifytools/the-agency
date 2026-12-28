import { api } from "@/lib/api"
import { filenameFromDisposition, type PdfFile } from "@/lib/pdf-download"
import type { PublicDigest } from "@/lib/client-share-link-api"
import type { PhaseStatus, ProjectStatus, ReportProfile, TaskStatus } from "@/lib/types"

/** API de la vista de quien tiene el acceso limitado a unos clientes. */
export interface PortalClient {
  id: number
  name: string
  website: string | null
  report_profile: ReportProfile | null
}

export interface PortalPhase {
  id: number
  name: string
  milestone: boolean
  status: PhaseStatus
  start_date: string | null
  due_date: string | null
}

export interface PortalProject {
  id: number
  name: string
  status: ProjectStatus
  start_date: string | null
  target_end_date: string | null
  tasks_total: number
  tasks_done: number
  phases: PortalPhase[]
}

export interface PortalTask {
  id: number
  title: string
  description: string | null
  status: TaskStatus
  due_date: string | null
  scheduled_date: string | null
  completed_at: string | null
  project: string | null
  assignee: string | null
}

export type PortalStatus = "pending" | "in_progress" | "in_review" | "completed"

const base = (clientId: number) => `/portal/clients/${clientId}`

export const clientPortalApi = {
  clients: () => api.get<PortalClient[]>("/portal/clients").then((r) => r.data),
  projects: (clientId: number) => api.get<PortalProject[]>(`${base(clientId)}/projects`).then((r) => r.data),
  tasks: (clientId: number) => api.get<PortalTask[]>(`${base(clientId)}/tasks`).then((r) => r.data),
  createTask: (clientId: number, data: { title: string; description?: string; due_date?: string }) =>
    api.post<PortalTask>(`${base(clientId)}/tasks`, data).then((r) => r.data),
  setTaskStatus: (clientId: number, taskId: number, status: PortalStatus) =>
    api.patch<PortalTask>(`${base(clientId)}/tasks/${taskId}`, { status }).then((r) => r.data),
  reports: (clientId: number) => api.get<PublicDigest[]>(`${base(clientId)}/reports`).then((r) => r.data),
  reportPdf: (clientId: number, digestId: number): Promise<PdfFile> =>
    api.get<Blob>(`${base(clientId)}/reports/${digestId}/pdf`, { responseType: "blob", timeout: 60_000 })
      .then((r) => ({ blob: r.data, filename: filenameFromDisposition(r.headers["content-disposition"], "informe.pdf") })),
}
