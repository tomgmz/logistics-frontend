import proxyApi from '@/lib/api/auth.api'
import { auditActionLabel } from '@/lib/log-labels'
import { roleLabel } from '@/lib/roles'
import { auditTypeLabel } from '@/components/admin/LogTables'
import { downloadXlsx, manilaCellDate, manilaDateStamp, type XlsxColumn } from '@/lib/xlsx-export'

export type LogType =
  // A person acted on their own credentials or session.
  | 'auth'
  // An admin created, changed, or removed somebody else's account.
  | 'user_management'
  // Permissions granted or revoked, and attempts that were refused.
  | 'access_control'
  // A document or proof photo was attached or removed.
  | 'document_activity'
  // Records left the system in bulk.
  | 'data_export'
  | 'admin_activity'
  | 'vehicle_activity'
  | 'booking'
  | 'driver_activity'
  /** @deprecated pre-split rows only — see the log split migration. */
  | 'user_activity'
  /** @deprecated technical failures now live in system_logs. */
  | 'system_error'

export interface LogUser {
  role:       string | null
  first_name: string | null
  last_name:  string | null
}

export interface AuditLog {
  log_id:      string
  user_id:     string | null
  log_type:    LogType
  action:      string
  description: string | null
  timestamp:   string
  users:       LogUser | null
}

export interface LogStats {
  total:             number
  auth:              number
  user_management:   number
  access_control:    number
  document_activity: number
  data_export:       number
  admin_activity:    number
  vehicle_activity:  number
  booking:           number
  driver_activity:   number
  user_activity:     number
  system_error:      number
}

export interface GetLogsParams {
  page?:     number
  limit?:    number
  sort?:     'asc' | 'desc'
  log_type?: LogType
  search?:   string
  /** Manila days, YYYY-MM-DD, inclusive. */
  from?:     string
  to?:       string
  /** true = the Archive (3–12 months old); otherwise the last 3 months. */
  archived?: boolean
}

export interface GetLogsResponse {
  data:  AuditLog[]
  total: number
  page:  number
  limit: number
}

interface ApiResponse<T> {
  status: string
  data:   T
  message?: string
}

async function get<T>(url: string, params?: Record<string, unknown>): Promise<T> {
  const { data } = await proxyApi.get<ApiResponse<T>>(url, { params })
  return data.data
}

const B = '/admin/audit-logs'

export const auditLogService = {
  getAll: (params: GetLogsParams): Promise<GetLogsResponse> =>
    proxyApi
      .get<ApiResponse<AuditLog[]> & { total: number; page: number; limit: number }>(B, { params })
      .then((r) => ({
        data:  r.data.data,
        total: r.data.total,
        page:  r.data.page,
        limit: r.data.limit,
      })),

  getStats: (): Promise<LogStats> =>
    get<LogStats>(`${B}/stats`),

  getById: (id: string): Promise<AuditLog> =>
    get<AuditLog>(`${B}/${id}`),
}

export type ExportLogsParams = Omit<GetLogsParams, 'page' | 'limit'>

/** Same as the backend's AUDIT_EXPORT_ROW_CAP. */
export const AUDIT_EXPORT_ROW_CAP = 10_000

const AUDIT_XLSX_COLUMNS: XlsxColumn<AuditLog>[] = [
  { label: 'Timestamp (PHT)', width: 20, value: (l) => manilaCellDate(l.timestamp) },
  { label: 'Type',            width: 18, value: (l) => auditTypeLabel(l.log_type) },
  { label: 'Action',          width: 28, value: (l) => auditActionLabel(l.action) },
  { label: 'Description',     width: 70, value: (l) => l.description },
  { label: 'User',            width: 24, value: (l) =>
      [l.users?.first_name, l.users?.last_name].filter(Boolean).join(' ') || null },
  { label: 'Role',            width: 18, value: (l) => roleLabel(l.users?.role) || null },
  { label: 'User ID',         width: 38, value: (l) => l.user_id },
  { label: 'Log ID',          width: 38, value: (l) => l.log_id },
]

/**
 * Fetches every row matching the filters (up to the cap) and downloads them as
 * an .xlsx. Shared by the Company Admin page and the IT Admin audit tab.
 */
export async function exportAuditLogsXlsx(
  params: ExportLogsParams,
): Promise<{ count: number; truncated: boolean }> {
  const { data: body } = await proxyApi.get<
    ApiResponse<AuditLog[]> & { meta: { truncated: boolean; count: number } }
  >(`${B}/export`, { params })

  const rows = body?.data ?? []
  if (rows.length > 0) {
    await downloadXlsx(`audit_logs_${manilaDateStamp()}.xlsx`, 'Audit Logs', rows, AUDIT_XLSX_COLUMNS)
  }
  return { count: rows.length, truncated: !!body?.meta?.truncated }
}
