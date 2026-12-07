import proxyApi, { initCsrf } from '@/lib/api/auth.api'
import type { PagedResponse, PageRequest } from '@/lib/hooks/useServerTable'

/**
 * Client support conversations (2026-11-22): the help assistant, our team and
 * email in one thread, the Intercom / Zendesk model.
 *
 *   assistant  the client is with the help assistant (staff don't see it in Waiting)
 *   waiting    handed to the team, or the client wrote again: the team owes a reply
 *   replied    the team answered; the client owes one (reminder at 3 quiet days, closed at 7)
 *   resolved   closed for good (2026-12-07): a read-only transcript (staff
 *              Transcripts tab). The client's next question starts a new
 *              conversation, linked back with follows_id.
 */

export type ChatStatus = 'assistant' | 'waiting' | 'replied' | 'resolved'
export type ChatAuthor = 'client' | 'assistant' | 'staff' | 'system'

export interface ChatMessage {
  message_id:         string
  conversation_id:    string
  author:             ChatAuthor
  author_id:          string | null
  content:            string
  attachment_url:     string | null
  attachment_stamped: boolean
  via:                'chat' | 'email'
  meta:               { ai?: boolean; faq_id?: string; event?: string } | null
  created_at:         string
}

export interface ChatConversation {
  conversation_id:     string
  conversation_number: number
  reference:           string
  client_id:           string
  client_user_id:      string
  title:               string
  status:              ChatStatus
  handed_over_at:      string | null
  last_message_at:     string
  last_staff_replier_id: string | null
  /** The staff member handling it (first to reply; "Take over" moves it). */
  assigned_to:         string | null
  assignee_name?:      string | null
  resolved_at:         string | null
  resolved_reason:     'staff' | 'auto' | null
  /** Who resolved it (null when it closed by itself: resolved_reason 'auto'). */
  resolver_name?:      string | null
  /** The closed conversation this one follows up. */
  follows_id:          string | null
  follows_reference?:  string | null
  created_at:          string
  /** List rows only. */
  last_message?:       { author: ChatAuthor; content: string; created_at: string } | null
  unread_count?:       number
  /** Staff rows. */
  company_name?:       string | null
  client_name?:        string | null
}

export interface ChatDetail extends ChatConversation {
  messages: ChatMessage[]
  authors:  Record<string, { name: string; role: string }>
  client_email?: string | null
}

/**
 * Staff inbox views. Conversations tab (open): waiting, mine, replied, open.
 * Transcripts tab (closed, final): resolved (reached the team),
 * assistant_closed (the assistant answered alone), closed (all).
 */
export type InboxStatus = 'waiting' | 'mine' | 'replied' | 'open' | 'resolved' | 'assistant_closed' | 'closed'
export type InboxCounts = Record<InboxStatus, number>

export const CHAT_STATUS_LABEL: Record<ChatStatus, string> = {
  assistant: 'Answered by assistant',
  waiting:   'Waiting for team',
  replied:   'Team replied',
  resolved:  'Closed',
}

export const supportChatService = {
  // ── Client ──
  async mine(): Promise<ChatConversation[]> {
    const { data } = await proxyApi.get<{ data: ChatConversation[] }>('/support/conversations')
    return data.data ?? []
  },
  /** followsId: the closed conversation the client asked again from. */
  async start(title: string, followsId?: string | null): Promise<ChatConversation> {
    await initCsrf()
    const { data } = await proxyApi.post<{ data: ChatConversation }>('/support/conversations', { title, ...(followsId ? { follows_id: followsId } : {}) })
    return data.data
  },
  async get(id: string): Promise<ChatDetail> {
    const { data } = await proxyApi.get<{ data: ChatDetail }>(`/support/conversations/${id}`)
    return data.data
  },
  /** The assistant part: the question and the answer the client was shown. */
  async lines(id: string, lines: { author: 'client' | 'assistant'; text: string; meta?: { ai?: boolean; faq_id?: string } | null }[]): Promise<void> {
    await initCsrf()
    await proxyApi.post(`/support/conversations/${id}/lines`, { lines })
  },
  async handOver(id: string): Promise<ChatConversation> {
    await initCsrf()
    const { data } = await proxyApi.post<{ data: ChatConversation }>(`/support/conversations/${id}/handover`)
    return data.data
  },
  async send(id: string, body: { content: string; attachment_url?: string }): Promise<ChatMessage> {
    await initCsrf()
    const { data } = await proxyApi.post<{ data: ChatMessage }>(`/support/conversations/${id}/messages`, body)
    return data.data
  },
  async read(id: string): Promise<void> {
    await initCsrf()
    await proxyApi.patch(`/support/conversations/${id}/read`)
  },

  // ── Staff ──
  async inboxPage(params: PageRequest & { status: InboxStatus; search?: string; sort?: 'asc' | 'desc' }): Promise<PagedResponse<ChatConversation, { counts: InboxCounts }>> {
    const { data } = await proxyApi.get<PagedResponse<ChatConversation, { counts: InboxCounts }>>('/support/inbox', { params })
    return { data: data.data, meta: data.meta }
  },
  async inboxGet(id: string): Promise<ChatDetail> {
    const { data } = await proxyApi.get<{ data: ChatDetail }>(`/support/inbox/${id}`)
    return data.data
  },
  /**
   * A staff reply. `last_seen_message_id` lets the server refuse it (409, code
   * 'updated') when a colleague replied after that; `force` sends anyway.
   * Refused with code 'assigned' when a colleague is handling it.
   */
  async reply(id: string, body: { content: string; attachment_url?: string; last_seen_message_id?: string | null; force?: boolean }): Promise<ChatMessage> {
    await initCsrf()
    const { data } = await proxyApi.post<{ data: ChatMessage }>(`/support/inbox/${id}/messages`, body)
    return data.data
  },
  async takeOver(id: string): Promise<ChatConversation> {
    await initCsrf()
    const { data } = await proxyApi.post<{ data: ChatConversation }>(`/support/inbox/${id}/take-over`)
    return data.data
  },
  async staffRead(id: string): Promise<void> {
    await initCsrf()
    await proxyApi.patch(`/support/inbox/${id}/read`)
  },
  async resolve(id: string): Promise<ChatConversation> {
    await initCsrf()
    const { data } = await proxyApi.post<{ data: ChatConversation }>(`/support/inbox/${id}/resolve`)
    return data.data
  },
}
