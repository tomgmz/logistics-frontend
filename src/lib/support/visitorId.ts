'use client'

/**
 * A random id for this browser, sent with a landing-page visitor's AI questions
 * so the server counts the hourly limit per browser instead of per network
 * address: many phones on Globe / Smart, or a whole office, share one address.
 *
 * Not a tracker and not secret: random, nothing about the person, kept only in
 * this browser (localStorage). Where storage is blocked (some private modes)
 * the id lasts for the tab; the server then still has its per-address ceiling.
 */

const KEY = 'help-visitor-id'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

let tabId: string | null = null

/** RFC 4122 version 4. crypto.randomUUID needs Safari 15.4+, so build it from getRandomValues. */
function newId(): string {
  const b = new Uint8Array(16)
  crypto.getRandomValues(b)
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export function visitorId(): string {
  try {
    const kept = window.localStorage.getItem(KEY)
    if (kept && UUID.test(kept)) return kept
    const id = tabId ?? newId()
    window.localStorage.setItem(KEY, id)
    tabId = id
    return id
  } catch {
    tabId = tabId ?? newId()
    return tabId
  }
}
