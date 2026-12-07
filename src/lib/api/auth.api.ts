import axios, { AxiosInstance, AxiosError } from 'axios'
import { getApiUrl } from './api-url'
import { AuthStatusResponse } from '@/app/types/auth/auth.types'
import { useAuthStore } from '@/lib/store/auth.store'
import { goHomeSignedOut, type SignedOutReason } from '@/lib/auth-redirect'

const directApi: AxiosInstance = axios.create({
  baseURL: getApiUrl(),
  headers: { 'Content-Type': 'application/json' },
  withCredentials: true,
})

const proxyApi: AxiosInstance = axios.create({
  baseURL: '/api/proxy',
  headers: { 'Content-Type': 'application/json' },
  withCredentials: true,
})

const nextApi: AxiosInstance = axios.create({
  baseURL: '',
  headers: { 'Content-Type': 'application/json' },
  withCredentials: true,
})

function getCsrfToken(): string | null {
  if (typeof document === 'undefined') return null
  const match = document.cookie.match(/csrf_token=([^;]+)/)
  return match ? decodeURIComponent(match[1]) : null
}

let csrfPromise: Promise<void> | null = null

export async function initCsrf(): Promise<void> {
  if (getCsrfToken()) return
  if (csrfPromise) return csrfPromise

  csrfPromise = proxyApi
    .get('/auth/csrf')
    .then(() => {})
    .catch((err) => {
      csrfPromise = null
      throw err
    })

  return csrfPromise
}

/**
 * Attach the CSRF header to every write, fetching a token first if we have none.
 *
 * This used to attach the header only when the cookie already happened to exist,
 * leaving each call site responsible for calling `initCsrf()` beforehand — and
 * `createBooking`, among others, did not. That was survivable only because the
 * API was not checking the header at all. Now that it is, the guarantee has to
 * live here, where no new call site can forget it.
 */
proxyApi.interceptors.request.use(
  async (config) => {
    const method = config.method?.toLowerCase() ?? ''
    if (['post', 'put', 'patch', 'delete'].includes(method)) {
      if (!getCsrfToken()) {
        // Best effort: a failure here should surface as the real request's
        // error, not as an opaque one from the token fetch.
        await initCsrf().catch(() => {})
      }
      const token = getCsrfToken()
      if (token) config.headers['X-CSRF-Token'] = token
    }
    return config
  },
  (error: AxiosError) => Promise.reject(error)
)

/**
 * True when a refresh failed because the session is really over: the API
 * answered 401. Anything else (backend unreachable or waking up, a 5xx) is
 * temporary, and the user stays signed in so the next request can try again.
 */
export function isSessionDead(err: unknown): boolean {
  return axios.isAxiosError(err) && err.response?.status === 401
}

/** The session ended because the account was deactivated or archived. */
export function isAccountInactive(err: unknown): boolean {
  return isSessionDead(err)
    && (err as AxiosError<{ code?: string }>).response?.data?.code === 'ACCOUNT_INACTIVE'
}

/** The session ended because the client's contract ended 8+ days ago (2026-11-07). */
export function isContractEnded(err: unknown): boolean {
  return isSessionDead(err)
    && (err as AxiosError<{ code?: string }>).response?.data?.code === 'CONTRACT_ENDED'
}

/** The session was ended because its sign-in token was used from somewhere else (2026-11-14). */
export function isSessionReused(err: unknown): boolean {
  return isSessionDead(err)
    && (err as AxiosError<{ code?: string }>).response?.data?.code === 'SESSION_REUSED'
}

/** The session ended because the account signed in on another browser or device (2026-11-19). */
export function isSessionReplaced(err: unknown): boolean {
  return isSessionDead(err)
    && (err as AxiosError<{ code?: string }>).response?.data?.code === 'SESSION_REPLACED'
}

/** The signed-out notice to show for a refused refresh, if any. */
export function signedOutReasonOf(err: unknown): SignedOutReason | undefined {
  if (isAccountInactive(err)) return 'inactive'
  if (isContractEnded(err))   return 'contract_ended'
  if (isSessionReused(err))   return 'reused'
  if (isSessionReplaced(err)) return 'replaced'
  return undefined
}

const REFRESHED_AT_KEY = 'auth-refreshed-at'
let refreshInFlight: Promise<void> | null = null

/**
 * Renew the access token: once per tab at a time, and one tab at a time.
 *
 * The session row holds a single access-token hash, and every refresh replaces
 * it. Two tabs refreshing at once could leave the browser's cookie holding the
 * token the database had already replaced, so the next check failed, and on a
 * page load that signed the user out. A browser-wide lock makes refreshes take
 * turns, and a tab that waited behind another tab's refresh skips its own: the
 * cookie it needs was just set for the whole browser.
 */
export function refreshSession(): Promise<void> {
  refreshInFlight ??= runRefresh().finally(() => { refreshInFlight = null })
  return refreshInFlight
}

async function runRefresh(): Promise<void> {
  const requestedAt = Date.now()
  const refresh = async () => {
    let last = 0
    try { last = Number(window.localStorage.getItem(REFRESHED_AT_KEY) ?? 0) } catch { /* storage blocked */ }
    if (last >= requestedAt) return
    await nextApi.post('/api/auth/refresh')
    try { window.localStorage.setItem(REFRESHED_AT_KEY, String(Date.now())) } catch { /* storage blocked */ }
  }
  if (typeof navigator !== 'undefined' && navigator.locks) {
    await navigator.locks.request('auth-refresh', refresh)
  } else {
    await refresh()
  }
}

/**
 * The channel is per user — `auth_sync_<user_id>` — because that is what
 * AuthRehydrator subscribes to. Posting to a bare 'auth_sync' reached nobody, so
 * a session that died here never cleared the store in this tab or any other.
 */
function broadcastLogout(): void {
  if (typeof window === 'undefined') return
  const userId = useAuthStore.getState().user?.user_id
  if (!userId) return
  const ch = new BroadcastChannel(`auth_sync_${userId}`)
  ch.postMessage({ type: 'LOGOUT' })
  ch.close()
}

proxyApi.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as typeof error.config & { _retry?: boolean }

    const url = originalRequest?.url ?? ''
    const isExcluded =
      url.includes('/auth/refresh')     ||
      url.includes('/auth/verify-otp')  ||
      url.includes('/auth/request-otp') ||
      url.includes('/auth/login')       ||
      url.includes('/auth/status')      ||
      url.includes('/auth/csrf')        ||
      url.includes('/auth/logout')      ||
      url.includes('/api/auth/me')

    // The backend refused this because the account is no longer active, not
    // because the token aged out. Refreshing cannot fix that — refreshAccessToken
    // performs the same status check and would fail identically — so skip
    // straight to signing out, and say why.
    const errorCode = (error.response?.data as { code?: string } | undefined)?.code
    if (error.response?.status === 401 && errorCode === 'ACCOUNT_INACTIVE') {
      broadcastLogout()
      goHomeSignedOut('inactive')
      return Promise.reject(error)
    }

    if (error.response?.status === 401 && !originalRequest?._retry && !isExcluded) {
      originalRequest!._retry = true

      try {
        await refreshSession()
      } catch (refreshError) {
        // Only a refused refresh ends the session. A temporary failure fails
        // just this request; the user stays signed in.
        if (!isSessionDead(refreshError)) return Promise.reject(error)
        broadcastLogout()
        goHomeSignedOut(signedOutReasonOf(refreshError))
        return Promise.reject(refreshError)
      }
      return proxyApi(originalRequest!)
    }

    return Promise.reject(error)
  }
)

export interface ModulePermission {
  module_key: string
  can_view:   boolean
  can_create: boolean
  can_edit:   boolean
  can_delete: boolean
  can_export: boolean
}

export interface AuthUser {
  user_id:    string
  email:      string
  first_name: string | null
  last_name:  string | null
  role:       string
  status:     string
  must_change_password: boolean
  /** Why the password change is forced: null = a new account, 'it_reset' = the IT Administrator reset it. */
  must_change_reason?: 'it_reset' | null
  /**
   * From /auth/me: this Company Administrator is standing in for a departed IT
   * Administrator (2026-11-06) and may use the IT Administrator pages.
   */
  it_standin?: boolean
  module_permissions?: ModulePermission[]
  clients?: {
    client_id:       string
    company_name:    string | null
    billing_address: string | null
  } | null
  drivers?: {
    driver_id:        string
    license_number:   string
    license_expiry:   string
    status:           string
  } | null
}

export interface AuthResponse {
  user:         AuthUser
  expiresAt:    string
  accessToken:  string
  refreshToken: string
  portalUrl:    string
}

/** Sign-in email step: does this address have an account? Archived (deleted) ones don't. */
export async function checkEmailRegistered(email: string): Promise<boolean> {
  const { data } = await directApi.post<{ status: string; data: { registered: boolean } }>(
    '/auth/check-email',
    { email }
  )
  return data.data.registered
}

export async function getAuthStatus(email: string): Promise<AuthStatusResponse> {
  const { data } = await directApi.post<{ status: string; data: AuthStatusResponse }>(
    '/auth/status',
    { email }
  )
  return data.data
}

export async function requestOtp(email: string): Promise<void> {
  await directApi.post('/auth/request-otp', { email })
}

export async function verifyOtp(
  email:        string,
  code:         string,
  device_info?: string
): Promise<AuthResponse> {
  const { data } = await nextApi.post('/api/auth/verify-otp', {
    email,
    code,
    device_info: device_info ?? getDeviceInfo(),
    platform:    'web',
  })
  return data.data as AuthResponse
}

export async function loginWithPassword(
  email:        string,
  password:     string,
  device_info?: string
): Promise<AuthResponse> {
  const { data } = await nextApi.post('/api/auth/login', {
    email,
    password,
    device_info: device_info ?? getDeviceInfo(),
    platform:    'web',
  })
  return data.data as AuthResponse
}

export async function changePassword(password: string): Promise<void> {
  await proxyApi.post('/auth/change-password', { password })
}

/**
 * Ask for a reset link: sent straight away to IT Administrator, Company
 * Administrator and General Manager accounts, after approval for everyone else.
 *
 * Resolves the same way whether or not the address has an account — the API
 * answers neutrally on purpose, so the UI must not try to infer anything from it.
 * Goes direct (like getAuthStatus/requestOtp) rather than through the Next route
 * handlers: there is no session and no cookie to set.
 */
export async function requestPasswordReset(email: string): Promise<string> {
  const { data } = await directApi.post<{ status: string; message: string }>(
    '/auth/forgot-password',
    { email }
  )
  return data.message
}

export interface ResetTokenStatus {
  valid:       boolean
  email?:      string
  expires_at?: string
}

export async function verifyResetToken(token: string): Promise<ResetTokenStatus> {
  const { data } = await directApi.post<{ status: string; data: ResetTokenStatus }>(
    '/auth/reset-password/verify',
    { token }
  )
  return data.data
}

export async function completePasswordReset(token: string, password: string): Promise<void> {
  await directApi.post('/auth/reset-password', { token, password })
}

export async function getMe(): Promise<AuthUser> {
  const { data } = await nextApi.get('/api/auth/me')
  return data.data as AuthUser
}

export async function logout(): Promise<void> {
  await nextApi.post('/api/auth/logout')
}

export async function logoutAll(): Promise<void> {
  await nextApi.post('/api/auth/logout-all')
}

/** The signed-in account as the Profile page shows it (2026-11-07). */
export interface Profile {
  user_id:       string
  email:         string
  phone:         string | null
  role:          string
  status:        string
  first_name:    string | null
  middle_name:   string | null
  last_name:     string | null
  suffix:        string | null
  created_at:    string
  last_login_at: string | null
  /** Clients only. */
  company_name?: string | null
  contract?:     ProfileContract
}

/** A client's contract on the Profile page (days counted in Philippine time). */
export interface ProfileContract {
  state:        'ok' | 'grace' | 'ended'
  valid_until:  string | null
  access_until: string | null
  today:        string
  /** Days from today to valid_until; negative once it has passed. */
  days_left:    number | null
}

export async function getProfile(): Promise<Profile> {
  const { data } = await proxyApi.get('/auth/profile')
  return data.data as Profile
}

function getDeviceInfo(): string {
  if (typeof navigator === 'undefined') return 'Unknown'
  return `${navigator.platform} — ${navigator.userAgent.split(' ').slice(-1)[0]}`
}

export default proxyApi