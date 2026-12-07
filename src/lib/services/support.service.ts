import { getApiUrl } from '@/lib/api/api-url'
import { maskId } from '@/lib/masked-id'
import { visitorId } from '@/lib/support/visitorId'
import proxyApi, { initCsrf } from '@/lib/api/auth.api'

/**
 * The help assistant's calls (signed-in clients and landing-page visitors) and
 * the helpers that open it. Conversations with our team are in
 * support-chat.service.ts. Support tickets were removed 2026-12-07.
 */

/** What POST /support/assistant answers. */
/** inquiry: the visitor wants to become a client or join 8338 (landing page offers the contact form only then). */
export type AssistantAnswer =
  | { status: 'answered'; answer: string; source_ids: string[]; inquiry?: boolean }
  | { status: 'off_topic'; inquiry?: boolean }
  | { status: 'not_in_knowledge'; inquiry?: boolean }
  | { status: 'unavailable' }
  /**
   * A limit was reached (hour: this account / browser / network; day: all
   * visitors together). The chat says so and when it lifts, then falls back to
   * the keyword answers. retry_after is in seconds.
   */
  | { status: 'limited'; scope: 'hour' | 'day'; retry_after: number }

/** A 429 from an assistant route, read as 'limited'; anything else is null. */
function limitedFrom(status: number, body: unknown): AssistantAnswer | null {
  if (status !== 429) return null
  const b = (body ?? {}) as { retryAfter?: unknown; scope?: unknown }
  const retry = typeof b.retryAfter === 'number' && b.retryAfter > 0 ? b.retryAfter : 60 * 60
  return { status: 'limited', scope: b.scope === 'day' ? 'day' : 'hour', retry_after: retry }
}

export const supportService = {
  /**
   * The assistant's AI answer (Gemini, grounded in the FAQ), asked when the
   * keyword matcher has no confident answer. Signed-in clients only. Any
   * failure reads as 'unavailable', so the chat falls back to keyword answers.
   */
  async ask(question: string, earlier: string[]): Promise<AssistantAnswer> {
    try {
      await initCsrf()
      const { data } = await proxyApi.post<{ data: AssistantAnswer }>('/support/assistant', { question, earlier })
      return data.data ?? { status: 'unavailable' }
    } catch (err) {
      const res = (err as { response?: { status?: number; data?: unknown } })?.response
      return (res?.status && limitedFrom(res.status, res.data)) || { status: 'unavailable' }
    }
  },

  /**
   * The same for a visitor on the landing page (not signed in): public
   * knowledge only, a Turnstile token per question, no cookies, and this
   * browser's random id (the hourly limit counts per browser). A limit reads as
   * 'limited'; any other failure (captcha, server) as 'unavailable'.
   */
  async askPublic(question: string, earlier: string[], captchaToken: string | undefined): Promise<AssistantAnswer> {
    try {
      const res = await fetch(`${getApiUrl()}/public/assistant`, {
        method:      'POST',
        headers:     { 'Content-Type': 'application/json' },
        credentials: 'omit',
        body:        JSON.stringify({ question, earlier, captcha_token: captchaToken, visitor_id: visitorId() }),
      })
      const body = await res.json().catch(() => null) as { data?: AssistantAnswer } | null
      if (!res.ok) return limitedFrom(res.status, body) ?? { status: 'unavailable' }
      return body?.data ?? { status: 'unavailable' }
    } catch {
      return { status: 'unavailable' }
    }
  },

}

/**
 * Ask the help assistant to open, from anywhere in the client portal. The
 * client's messages live in it too: tab 'messages', optionally on one
 * conversation.
 */
export type HelpTab = 'home' | 'chat' | 'messages'
export const OPEN_HELP_EVENT = 'open-help-assistant'
export function openHelpAssistant(tab: HelpTab = 'chat', conversationId?: string): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_HELP_EVENT, { detail: { tab, conversationId } }))
}

/**
 * The help-assistant tab a link asks for (`/client/...?chat=messages`), or null.
 * An old ?chat=tickets link (tickets removed 2026-12-07) opens Messages.
 * The assistant is mounted once in the client layout and only reads `?chat=`
 * on its first render, so a link into it from inside the portal is opened with
 * openHelpAssistant() instead of a navigation that would do nothing.
 */
export function helpTabFromUrl(url: string): HelpTab | null {
  const u = new URL(url, 'http://local')
  if (!u.pathname.startsWith('/client')) return null
  const tab = u.searchParams.get('chat')
  if (tab === 'tickets') return 'messages'
  return tab === 'home' || tab === 'chat' || tab === 'messages' ? tab : null
}

/** Where the client's messages open from outside the portal (e.g. /messages, a push tap). */
export function clientMessagesHref(conversationId?: string): string {
  // The address carries the masked code, never the raw id (2026-11-28).
  return `/client/dashboard?chat=messages${conversationId ? `&conversation=${encodeURIComponent(maskId('conversation', conversationId))}` : ''}`
}
