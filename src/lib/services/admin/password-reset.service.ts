import proxyApi from '@/lib/api/auth.api'
import type { PagedResponse, PageRequest } from '@/lib/hooks/useServerTable'

interface ApiResponse<T> {
  status:   string
  data:     T
  message?: string
}

export type ResetRequestStatus =
  | 'pending' | 'sent' | 'completed' | 'cancelled' | 'expired'

/**
 * Why a 'cancelled' request was closed (2026-12-01). Only 'rejected' and
 * 'dismissed' are the IT Administrator's doing; the rest are the system tidying
 * up. Null on rows closed before the reason was recorded.
 */
export type ResetCloseReason =
  | 'rejected' | 'dismissed' | 'replaced' | 'signed_in'
  | 'password_changed' | 'stale' | 'send_failed'

export interface PasswordResetRequest {
  request_id:       string
  user_id:          string
  email:            string
  requested_role:   string
  handler_group:    'company_admin' | 'it_admin'
  status:           ResetRequestStatus
  token_expires_at: string | null
  sent_by:          string | null
  sent_at:          string | null
  completed_at:     string | null
  close_reason?:    ResetCloseReason | null
  created_at:       string
  first_name:       string | null
  last_name:        string | null
}

const B = '/admin'

/**
 * The caller's own reset queue.
 *
 * There is no group parameter on purpose: the API derives the queue from the
 * caller's role, so the Company Admin and the IT Admin each see only their own
 * requests and neither can read the other's by asking.
 */
export const passwordResetService = {
  list: (includeClosed = false) =>
    proxyApi
      .get<ApiResponse<PasswordResetRequest[]>>(`${B}/password-resets`, {
        params: includeClosed ? { include_closed: 'true' } : undefined,
      })
      .then((r) => r.data.data ?? []),

  /** One page of the reset queue table; filters, search and the pending count are server-side. */
  listPage: (params: PageRequest & { filters?: string; search?: string; from?: string; to?: string }) =>
    proxyApi
      .get<PagedResponse<PasswordResetRequest, { unfiltered: number; pendingCount: number }>>(`${B}/password-resets`, {
        params: { include_closed: 'true', ...params },
      })
      .then((r) => ({ data: r.data.data, meta: r.data.meta })),

  send: (requestId: string) =>
    proxyApi
      .post<ApiResponse<PasswordResetRequest>>(`${B}/password-resets/${requestId}/send`)
      .then((r) => r.data.data),

  cancel: (requestId: string) =>
    proxyApi
      .patch<ApiResponse<PasswordResetRequest>>(`${B}/password-resets/${requestId}/cancel`)
      .then((r) => r.data.data),
}
