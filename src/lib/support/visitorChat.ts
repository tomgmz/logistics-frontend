'use client'

import { decryptString, encryptString } from '@/lib/secure-storage'

/**
 * A landing-page visitor's help-assistant chat, kept in THIS browser so it is
 * still there when they come back (user 2026-12-04, option 2: no account, so
 * nothing is saved on the server and the team never sees it).
 *
 * Stored in localStorage, encrypted with the browser's non-extractable key
 * (lib/secure-storage), as message drafts are. Dropped after 30 days without a
 * new message. Where storage or IndexedDB is blocked (some private-browsing
 * modes) nothing is kept and nothing throws: the chat lasts for the tab only.
 */

const KEY          = 'help-visitor-chat'
const MAX_AGE_MS   = 30 * 24 * 60 * 60 * 1000
const MAX_MESSAGES = 100

/** One chat line, with FAQ entries kept as their ids (answers are looked up again). */
export interface StoredChatLine {
  id:            number
  from:          'client' | 'bot'
  text:          string
  at?:           string
  faqId?:        string
  suggestionIds?: string[]
  offerTicket?:  boolean
  inquiry?:      boolean
  ai?:           boolean
}

export interface StoredVisitorChat {
  savedAt:        number
  lines:          StoredChatLine[]
  helped:         Record<number, boolean>
  questionsAfter: number | null
}

function local(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}

export async function loadVisitorChat(): Promise<StoredVisitorChat | null> {
  const ls = local()
  if (!ls) return null
  try {
    const plain = await decryptString(ls.getItem(KEY), KEY)
    if (!plain) return null
    const chat = JSON.parse(plain) as StoredVisitorChat
    if (!Array.isArray(chat.lines) || typeof chat.savedAt !== 'number' || Date.now() - chat.savedAt > MAX_AGE_MS) {
      ls.removeItem(KEY)
      return null
    }
    return chat
  } catch {
    return null
  }
}

export async function saveVisitorChat(chat: Omit<StoredVisitorChat, 'savedAt'>): Promise<void> {
  const ls = local()
  if (!ls) return
  try {
    // Only the greeting: nothing worth keeping.
    if (!chat.lines.some((l) => l.from === 'client')) { ls.removeItem(KEY); return }
    const lines  = chat.lines.slice(-MAX_MESSAGES)
    const sealed = await encryptString(JSON.stringify({ ...chat, lines, savedAt: Date.now() }), KEY)
    if (sealed) ls.setItem(KEY, sealed)
  } catch {
    // Full or blocked storage: the chat stays for this tab only.
  }
}
