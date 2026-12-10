// Google Business Profile: `backend/api/routes/gbp.py` y `client_gbp.py`.

export interface GbpConnectionView {
  id: number
  status: "connected" | "reconnect_required"
  google_email: string | null
  connected_by: string | null
  connected_at: string
}

export interface GbpLocationStatus {
  location_name: string
  title: string | null
  clients: { id: number; name: string }[]
  backfilled: boolean
  last_data_date: string | null
  last_synced_at: string | null
  error_code: string | null
  google_email: string | null
}

export interface GbpStatus {
  configured: boolean
  connections: GbpConnectionView[]
  locations: GbpLocationStatus[]
}

export interface GbpDisconnectResult {
  status: string
  google_revoked: boolean
  revoke_skipped: "shared_with_search_console" | null
  purged: { locations: number; daily_rows: number } | null
}

export interface ClientGbpLocation {
  location_name: string
  title: string | null
  address: string | null
  website: string | null
  linked_at: string | null
  backfilled: boolean
  last_data_date: string | null
  error_code: string | null
}

export interface ClientGbpView {
  connected_accounts: number
  locations: ClientGbpLocation[]
  max_locations: number
}

export interface GbpCandidate {
  location_name: string
  title: string | null
  address: string | null
  website: string | null
  account: string | null
  google_email: string | null
  linked: boolean
}
