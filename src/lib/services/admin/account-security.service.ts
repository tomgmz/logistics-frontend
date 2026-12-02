import proxyApi from '@/lib/api/auth.api'

interface ApiResponse<T> {
  status:   string
  data:     T
  message?: string
}

/** The temporary password, returned once. Never cache, store or log it. */
export interface TemporaryPassword {
  password:   string
  expires_at: string
}

/** How the IT Administrator confirmed it is really the person (goes on the audit record). */
export type IdentityVerification = 'callback' | 'in_person'

const B = '/admin/users'

/** The IT Administrator's account security actions (backend account-security.service.ts). */
export const accountSecurityService = {
  resetPassword: (userId: string, verification: IdentityVerification) =>
    proxyApi
      .post<ApiResponse<TemporaryPassword>>(`${B}/${userId}/reset-password`, { verification })
      .then((r) => r.data.data),

  lock: (userId: string, reason: string) =>
    proxyApi
      .post<ApiResponse<unknown>>(`${B}/${userId}/investigation-lock`, { reason })
      .then((r) => r.data.data),

  /** With resetPassword, a temporary password is set before sign-in reopens and returned once. */
  lift: (userId: string, opts: { resetPassword: boolean; verification: IdentityVerification | null }) =>
    proxyApi
      .post<ApiResponse<{ user_id: string; status: string; temporary: TemporaryPassword | null }>>(
        `${B}/${userId}/investigation-lock/lift`,
        { reset_password: opts.resetPassword, ...(opts.verification ? { verification: opts.verification } : {}) },
      )
      .then((r) => r.data.data),
}
