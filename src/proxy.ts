import { NextRequest, NextResponse } from 'next/server'
import { ROLE_ROUTES } from './constants/roles'
import { SIGNED_OUT_PARAM } from './lib/auth-redirect'
import { openToken } from './lib/server/token-cookies'

// '/reset-password' has to be public: whoever opens a reset link has no session
// (and may be permanently locked), so the guard would otherwise bounce them to
// '/' before they ever see the form.
// '/driver-setup' is public for the same reason '/reset-password' is: whoever
// opens it has no session yet, and the one-time token in the query string is the
// only credential involved. '/.well-known' must be reachable unauthenticated too
// — Android fetches assetlinks.json itself to verify the app may use passkeys
// for this domain, and it sends no cookies.
// '/data-export' is where a client's data export email lands, sent once their
// sign-in has closed after the contract ended: no session is possible, the
// token in the address is the only credential.
const PUBLIC_PATHS = ['/', '/favicon.ico', '/_next', '/api', '/change-password', '/reset-password', '/driver-setup', '/data-export', '/.well-known', '/messages']

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'))
}

// Every route outside PUBLIC_PATHS lives under one of the role portals. A path
// that is neither cannot match a page, so it goes straight through to Next's
// not-found page instead of being redirected — sending a mistyped link to the
// landing page (or a signed-in user to their portal) hid the fact that the
// link was wrong. Unknown paths *inside* a portal stay behind the portal guard
// below, so a signed-out visitor learns nothing about what the portals hold.
const PORTAL_PREFIXES = Array.from(new Set(Object.values(ROLE_ROUTES)))

function isPortalPath(pathname: string): boolean {
  return PORTAL_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'))
}

function getRoleFromToken(token: string): string | null {
  try {
    const [, payloadB64] = token.split('.')
    if (!payloadB64) return null

    const base64  = payloadB64.replace(/-/g, '+').replace(/_/g, '/')
    const json    = Buffer.from(base64, 'base64').toString('utf-8')
    const payload = JSON.parse(json)

    if (payload.type !== 'access' && payload.type !== 'refresh') return null

    return payload.role ?? null
  } catch {
    return null
  }
}

export async function proxy(req: NextRequest) {
  const res = await route(req)

  // A token cookie that is present but does not decrypt — left over from before
  // the cookies were encrypted, or tampered with — is already ignored above.
  // Delete it as well, so no readable token lingers in the browser until it
  // expires on its own.
  for (const name of ['access_token', 'refresh_token'] as const) {
    const raw = req.cookies.get(name)?.value
    if (raw && !(await openToken(name, raw))) res.cookies.delete(name)
  }
  return res
}

async function route(req: NextRequest): Promise<NextResponse> {
  const { pathname } = req.nextUrl

  // A client that has given up on its session arrives here. Take it at its word:
  // render the landing page and drop the cookies, rather than reading them and
  // sending the browser back to the portal it just fled — the two disagreeing
  // is what turns a stale cookie into an endless reload.
  // After a password reset ("?signin=reset") likewise: the reset revoked every
  // session, so cookies still in this browser are dead and would only bounce
  // the person into the portal and out again instead of the sign-in form.
  if (
    pathname === '/' &&
    (req.nextUrl.searchParams.get(SIGNED_OUT_PARAM) === '1' || req.nextUrl.searchParams.get('signin') === 'reset')
  ) {
    const res = NextResponse.next()
    res.cookies.delete('access_token')
    res.cookies.delete('refresh_token')
    res.cookies.delete('must_change_pw')
    return res
  }

  // Session cookies are encrypted (lib/server/token-cookies). One that does not
  // decrypt — tampered, or issued before encryption — counts as no cookie.
  const accessToken  = await openToken('access_token',  req.cookies.get('access_token')?.value)
  const refreshToken = await openToken('refresh_token', req.cookies.get('refresh_token')?.value)

  const mustChangePw = req.cookies.get('must_change_pw')?.value === '1'
  if (mustChangePw && !isPublicPath(pathname)) {
    const role        = accessToken ? getRoleFromToken(accessToken) : null
    const portal      = role ? (ROLE_ROUTES[role] ?? '/') : '/'
    const dest        = req.nextUrl.clone()
    dest.pathname     = '/change-password'
    dest.search       = `?redirect=${encodeURIComponent(portal)}`
    return NextResponse.redirect(dest)
  }

  // Redirect authenticated users away from landing page
  if (pathname === '/') {
    const sessionToken = accessToken ?? refreshToken
    if (sessionToken) {
      const role          = getRoleFromToken(sessionToken)
      const allowedPrefix = role ? ROLE_ROUTES[role] : null
      if (allowedPrefix) {
        const dest    = req.nextUrl.clone()
        dest.pathname = allowedPrefix
        return NextResponse.redirect(dest)
      }
    }
    return NextResponse.next()
  }

  if (isPublicPath(pathname) || !isPortalPath(pathname)) {
    return NextResponse.next()
  }

  // No tokens — redirect to landing page
  if (!accessToken && !refreshToken) {
    const homeUrl    = req.nextUrl.clone()
    homeUrl.pathname = '/'
    homeUrl.search   = ''
    return NextResponse.redirect(homeUrl)
  }

  if (!accessToken && refreshToken) {
    return NextResponse.next()
  }

  const role = getRoleFromToken(accessToken!)

  // Let AuthRehydrator refresh if refresh token exists
  if (!role && refreshToken) {
    return NextResponse.next()
  }

  // Access token invalid and no refresh token — clear and redirect
  if (!role) {
    const homeUrl    = req.nextUrl.clone()
    homeUrl.pathname = '/'
    homeUrl.search   = ''
    const res        = NextResponse.redirect(homeUrl)
    res.cookies.delete('access_token')
    return res
  }

  // Role not mapped
  const allowedPrefix = ROLE_ROUTES[role]
  if (!allowedPrefix) {
    const homeUrl    = req.nextUrl.clone()
    homeUrl.pathname = '/'
    homeUrl.search   = ''
    const res        = NextResponse.redirect(homeUrl)
    res.cookies.delete('access_token')
    res.cookies.delete('refresh_token')
    return res
  }

  // The General Manager may open the IT Administrator portal: while standing in
  // for a departed IT Administrator (2026-11-27; a Company Administrator before)
  // they work there. This routes on an unverified token like the rest of this
  // file, so it grants nothing: the it_admin layout sends a General Manager who
  // is not standing in back, and the API refuses them (authorize / moduleGuard
  // check it_standin).
  const adminInItPortal = role === 'general_manager' && (pathname === '/it_admin' || pathname.startsWith('/it_admin/'))

  // User is on the wrong portal for their role — redirect
  if (!adminInItPortal && !pathname.startsWith(allowedPrefix)) {
    const dashboardUrl    = req.nextUrl.clone()
    dashboardUrl.pathname = allowedPrefix
    return NextResponse.redirect(dashboardUrl)
  }

  const res = NextResponse.next()
  res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
  res.headers.set('Pragma', 'no-cache')
  res.headers.set('Expires', '0')
  return res
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|proxy|.*\\.png$|.*\\.jpg$|.*\\.jpeg$|.*\\.gif$|.*\\.svg$|.*\\.ico$|.*\\.webp$).*)',
  ],
}