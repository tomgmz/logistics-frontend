/**
 * Opens the landing page's sign-in pop-up from anywhere on the page (the help
 * assistant's "Open sign-in" under the forgot-password answer). The Navbar
 * owns the pop-up and listens for the event; from another page, "/?signin=open"
 * opens it after the landing page loads.
 */
export const OPEN_SIGN_IN_EVENT = 'landing:open-sign-in'

export function openSignInPopup(): void {
  if (typeof window === 'undefined') return
  if (window.location.pathname === '/') window.dispatchEvent(new Event(OPEN_SIGN_IN_EVENT))
  else window.location.href = '/?signin=open'
}
