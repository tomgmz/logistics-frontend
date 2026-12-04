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

  /** Activate a deactivated or locked account with a new temporary password, set before sign-in reopens; returned once. */
  activateWithReset: (userId: string, verification: IdentityVerification) =>
    proxyApi
      .post<ApiResponse<{ user_id: string; status: string; temporary: TemporaryPassword }>>(
        `${B}/${userId}/activate-with-reset`,
        { verification },
      )
      .then((r) => r.data.data),
}
