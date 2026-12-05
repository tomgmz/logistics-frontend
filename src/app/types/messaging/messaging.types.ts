export type ConversationContextType = 'direct' | 'booking_transit'

export type UserRole =
  | 'admin'
  | 'general_manager'
  | 'fleet_manager'
  | 'operations_manager'
  | 'client'
  | 'driver'
  | 'it_admin'

/** users.status of someone in a chat: inactive or archived closes a one-to-one chat (2026-11-18). */
export type AccountStatus = 'active' | 'inactive' | 'archived'

export interface MessageReaction  { emoji: string; user_id: string }
export interface MessageReplyTo   { message_id: string; content: string; sender_id: string }
export interface BookingRefRow    { booking_id: string; reference_number: string | null }

export interface ConversationWithDetails {
  conversation_id: string
  participant_a_id: string
  participant_b_id: string
  context_type: ConversationContextType
  booking_id: string | null
  created_at: string
  updated_at: string
  last_message_at: string | null
  participant_a_last_read_at: string | null
  participant_b_last_read_at: string | null
  other_user: {
    user_id: string
    first_name: string | null
    last_name: string | null
    role: UserRole
    email: string
    account_status?: AccountStatus
  }
  /** The booking the conversation was started for, if any. */
  booking?: BookingRefRow | null
  last_message: { message_id: string; content: string; sent_at: string; sender_id: string } | null
  unread_count: number
}

export interface MessageRow {
  message_id: string
  conversation_id: string
  sender_id: string
  receiver_id: string
  content: string
  sent_at: string
  deleted_by_sender: boolean
  deleted_by_receiver: boolean
  reply_to_message_id: string | null
  reply_to: MessageReplyTo | null
  reactions: MessageReaction[]
  message_type?: 'text' | 'image' | 'system'
  attachment_url?: string | null
  attachment_stamped?: boolean
}

export interface MessagableUser {
  user_id: string
  first_name: string | null
  last_name: string | null
  role: UserRole
  email: string
  /** A vendor's driver: one-to-one messages only, never in a group. */
  is_vendor_driver?: boolean
  booking_id?: string
  /** Client <-> driver only: the open bookings that link the two. */
  bookings?: BookingRefRow[]
}

export interface MessageParticipant {
  user_id: string
  first_name: string
  last_name: string
  role: UserRole
  email: string
  is_online?: boolean
  account_status?: AccountStatus
}

export interface Message {
  id: string
  conversation_id: string
  sender_id: string
  body: string
  created_at: string
  reply_to: MessageReplyTo | null
  reactions: MessageReaction[]
  /** A photo message's picture; `body` is then its caption (or PHOTO_PLACEHOLDER). */
  attachment_url?: string | null
  attachment_stamped?: boolean
}

/** What the server stores as the caption of a photo sent without one. */
export const PHOTO_PLACEHOLDER = '📷 Photo'

export interface Conversation {
  id: string
  participant_a_id: string
  participant_b_id: string
  participant_a_last_read_at: string | null
  participant_b_last_read_at: string | null
  participants: MessageParticipant[]
  last_message: { message_id: string; body: string; created_at: string; sender_id: string } | null
  unread_count: number
  context_type: ConversationContextType
  booking_id: string | null
}

export function toConversation(raw: ConversationWithDetails): Conversation {
  return {
    id:                         raw.conversation_id,
    participant_a_id:           raw.participant_a_id,
    participant_b_id:           raw.participant_b_id,
    participant_a_last_read_at: raw.participant_a_last_read_at,
    participant_b_last_read_at: raw.participant_b_last_read_at,
    participants: [{
      user_id:    raw.other_user.user_id,
      first_name: raw.other_user.first_name ?? '',
      last_name:  raw.other_user.last_name  ?? '',
      role:       raw.other_user.role,
      email:      raw.other_user.email,
      is_online:  false,
      account_status: raw.other_user.account_status ?? 'active',
    }],
    last_message: raw.last_message ? {
      message_id: raw.last_message.message_id,
      body:       raw.last_message.content,
      created_at: raw.last_message.sent_at,
      sender_id:  raw.last_message.sender_id,
    } : null,
    unread_count: raw.unread_count,
    context_type: raw.context_type,
    booking_id:   raw.booking_id,
  }
}

export function toMessage(raw: MessageRow): Message {
  return {
    id:              raw.message_id,
    conversation_id: raw.conversation_id,
    sender_id:       raw.sender_id,
    body:            raw.content,
    created_at:      raw.sent_at,
    reply_to:        raw.reply_to?.message_id ? raw.reply_to : null,
    reactions:       raw.reactions ?? [],
    attachment_url:     raw.attachment_url ?? null,
    attachment_stamped: !!raw.attachment_stamped,
  }
}

export interface GroupMessageRaw {
  message_id: string
  group_id: string
  sender_id: string
  content: string
  sent_at: string
  reply_to_message_id: string | null
  reply_to: MessageReplyTo | null
  reactions: MessageReaction[]
  message_type?: 'text' | 'image' | 'system'
  meta?: GroupSystemEvent | null
  attachment_url?: string | null
  attachment_stamped?: boolean
}

/** A group event shown as a centered line in the chat, not a speech bubble. */
export type GroupSystemEvent =
  | { event: 'renamed'; name: string; previous_name?: string | null }
  | { event: 'added'; user_ids: string[]; names: string[] }
  | { event: 'removed'; user_id: string; name: string }
  /** An invited person accepted; the line is sent in their name (2026-11-06). */
  | { event: 'joined'; user_id: string; name: string }
  /** The automatic "our team is back at 8 AM" line in a client's team chat. */
  | { event: 'after_hours' }

export interface GroupMemberRaw {
  status: 'pending' | 'accepted' | 'declined'
  invited_by: string
  last_read_at: string | null
  user: {
    user_id: string
    first_name: string | null
    last_name: string | null
    role: UserRole
    email: string
    account_status?: AccountStatus
  }
}

export interface GroupRaw {
  group_id: string
  name: string
  created_by: string
  created_at: string
  members: GroupMemberRaw[]
  last_message: { message_id: string; content: string; sent_at: string; sender_id: string } | null
  unread_count: number
  my_status: 'pending' | 'accepted' | 'declined'
  /** Set: this group is that client's "8338 Team" chat (2026-11-22). */
  client_id?: string | null
}

export interface GroupMessage {
  id: string
  group_id: string
  sender_id: string
  body: string
  created_at: string
  reply_to: MessageReplyTo | null
  reactions: MessageReaction[]
  kind: 'text' | 'system'
  meta: GroupSystemEvent | null
  attachment_url?: string | null
  attachment_stamped?: boolean
}

export interface GroupMember {
  user_id: string
  first_name: string
  last_name: string
  role: UserRole
  email: string
  status: 'pending' | 'accepted' | 'declined'
  invited_by: string
  last_read_at: string | null
  account_status?: AccountStatus
}

export interface Group {
  id: string
  name: string
  created_by: string
  members: GroupMember[]
  last_message: { message_id: string; body: string; created_at: string; sender_id: string } | null
  unread_count: number
  my_status: 'pending' | 'accepted' | 'declined'
  created_at: string
  /** Set: a client's "8338 Team" chat; its name and members are managed automatically. */
  client_id?: string | null
}

export function toGroup(raw: GroupRaw): Group {
  return {
    id:         raw.group_id,
    name:       raw.name,
    created_by: raw.created_by,
    created_at: raw.created_at,
    client_id:  raw.client_id ?? null,
    members: raw.members.map(m => ({
      user_id:      m.user.user_id,
      first_name:   m.user.first_name ?? '',
      last_name:    m.user.last_name  ?? '',
      role:         m.user.role,
      email:        m.user.email,
      status:       m.status,
      invited_by:   m.invited_by,
      last_read_at: m.last_read_at ?? null,
      account_status: m.user.account_status ?? 'active',
    })),
    last_message: raw.last_message ? {
      message_id: raw.last_message.message_id,
      body:       raw.last_message.content,
      created_at: raw.last_message.sent_at,
      sender_id:  raw.last_message.sender_id,
    } : null,
    unread_count: raw.unread_count ?? 0,
    my_status:    raw.my_status   ?? 'pending',
  }
}

export function toGroupMessage(raw: GroupMessageRaw): GroupMessage {
  return {
    id:         raw.message_id,
    group_id:   raw.group_id,
    sender_id:  raw.sender_id,
    body:       raw.content,
    created_at: raw.sent_at,
    reply_to:   raw.reply_to?.message_id ? raw.reply_to : null,
    reactions:  raw.reactions  ?? [],
    kind:       raw.message_type === 'system' ? 'system' : 'text',
    meta:       raw.meta ?? null,
    attachment_url:     raw.attachment_url ?? null,
    attachment_stamped: !!raw.attachment_stamped,
  }
}

export type UnifiedListItem =
  | { kind: 'dm';    data: Conversation }
  | { kind: 'group'; data: Group }

export interface ReadReceiptPayload      { conversation_id: string; reader_id: string; last_read_at: string }
export interface GroupReadReceiptPayload { group_id: string; user_id: string; read_at: string }
export interface GroupInvitePayload      { group_id: string; group_name: string }
export interface ReactionTogglePayload   { message_id: string; user_id: string; emoji: string; action: 'added' | 'removed'; group_id?: string; conversation_id?: string }
/** A booking offered in the "@" mention list. */
export interface MentionableBooking {
  booking_id:       string
  reference_number: string
  status:           string
  company_name:     string | null
  schedule_date:    string | null
}

/** The details card shown under a message that mentions a booking. */
export interface BookingMentionDetails extends MentionableBooking {
  call_time: string | null
  origin:    string | null
  drop_offs: string[]
  vehicle:   string | null
  drivers:   string[]
  /** A driver's short card for a booking they aren't on: number, status, schedule only. */
  limited?:  boolean
}
