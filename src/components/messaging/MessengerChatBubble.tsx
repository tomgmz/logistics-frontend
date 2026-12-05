'use client'

import { useStickToBottom } from '@/lib/hooks/useStickToBottom'
import AccountStatusTag, { replyClosedNotice } from './AccountStatusTag'
import { useEffect, useRef, useState, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, Loader2, Minus } from 'lucide-react'
import { useMessengerStore } from '@/lib/store/messenger.store'
import { useAuthStore } from '@/lib/store/auth.store'
import { messagingService } from '@/lib/services/messaging.service'
import type { MessageRow } from '@/lib/services/messaging.service'
import { groupMessagesByDate, isReadBy } from '@/app/utils/messaging.utils'
import { toConversation, toMessage, PHOTO_PLACEHOLDER } from '@/app/types/messaging/messaging.types'
import type {
  Conversation,
  Message,
  MessageReaction,
  ReactionTogglePayload,
} from '@/app/types/messaging/messaging.types'
import { useMessagingRealtime } from '@/lib/hooks/useMessagingRealtime'
import { useGlobalPresence } from '@/lib/hooks/useGlobalPresence'
import { useIsMobile } from '@/lib/hooks/useIsMobile'
import MessageInput from './MessageInput'
import MessageBubble from './MessageBubble'
import { MessageDateDivider, TypingMessage } from './MessageItem'
import { roleLabel, nameWithRole } from '@/lib/roles'
import { cachedFetch } from '@/lib/query/useApiQuery'
import { useCatchUp, useLiveIds } from '@/lib/hooks/useLiveTable'

const BUBBLE_W   = 338
const BUBBLE_GAP = 10
const MIN_COL_W  = 82

interface Props { conversationId: string; index: number }

function TypingDots() {
  return (
    <span className="flex items-center gap-[3px]">
      {[0, 1, 2].map(i => (
        <motion.span key={i} className="w-1 h-1 rounded-full bg-[var(--color-cyan)]/60 inline-block"
          animate={{ y: [0, -3, 0] }} transition={{ duration: 0.7, repeat: Infinity, delay: i * 0.15, ease: 'easeInOut' }} />
      ))}
    </span>
  )
}

function applyReactionToggle(msgs: Message[], payload: ReactionTogglePayload): Message[] {
  return msgs.map(m => {
    if (m.id !== payload.message_id) return m
    const base: MessageReaction[] = m.reactions.filter(r => r.user_id !== payload.user_id)
    return { ...m, reactions: payload.action === 'added' ? [...base, { emoji: payload.emoji, user_id: payload.user_id }] : base }
  })
}

export default function MessengerChatBubble({ conversationId, index }: Props) {
  const { closeChat, minimizeChat } = useMessengerStore()
  const { user }                    = useAuthStore()
  const currentUserId               = user?.user_id ?? ''
  const isMobile                    = useIsMobile()
  const onlineUserIds               = useGlobalPresence(currentUserId)
  const rightOffset                 = MIN_COL_W + index * (BUBBLE_W + BUBBLE_GAP)

  const [conv, setConv]               = useState<Conversation | null>(null)
  const [messages, setMessages]       = useState<Message[]>([])
  const [loadingConv, setLConv]       = useState(true)
  const [loadingMsgs, setLMsgs]       = useState(true)
  // Yours, as the chat opened (undefined until the conversation has loaded).
  const [myLastReadAt, setMyLastReadAt] = useState<string | null | undefined>(undefined)
  const [sending, setSending]         = useState(false)
  const [isTyping, setIsTyping]       = useState(false)
  const [otherLastReadAt, setOtherLastReadAt] = useState<string | null>(null)
  const [replyTo, setReplyTo]         = useState<{ messageId: string; content: string; senderName: string } | null>(null)

  const bottomRef    = useRef<HTMLDivElement>(null)
  const typingTimer  = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingIds   = useRef<Set<string>>(new Set())

  // Every message of yours up to the other person's last read has been seen.
  const isSeen = (m: Message) => !m.id.startsWith('optimistic-') && isReadBy(otherLastReadAt, m.created_at)

  // Load conversation metadata + initialise otherLastReadAt
  useEffect(() => {
    messagingService.getConversations()
      .then(raw => {
        const f = raw.find(c => c.conversation_id === conversationId)
        if (f) {
          setConv(toConversation(f))
          const myId = currentUserId
          setOtherLastReadAt(f.participant_a_id === myId ? f.participant_b_last_read_at : f.participant_a_last_read_at)
          setMyLastReadAt(f.participant_a_id === myId ? f.participant_a_last_read_at : f.participant_b_last_read_at)
        } else setMyLastReadAt(null)
      })
      .catch(() => setMyLastReadAt(null))
      .finally(() => {
        setLConv(false)
        // Only now, so your last read (where the unread starts) was read first.
        messagingService.markAsRead(conversationId).catch(() => {})
      })
  }, [conversationId, currentUserId])

  // The other person was archived, deactivated or restored: re-read only the
  // conversation (their status), not your read position or the messages.
  useLiveIds(['live:users'], (ids) => {
    const otherId = conv?.participants[0]?.user_id
    if (!otherId || !ids.has(otherId)) return
    messagingService.getConversations()
      .then(raw => {
        const f = raw.find(c => c.conversation_id === conversationId)
        if (f) setConv(toConversation(f))
      })
      .catch(() => {})
  })

  const fetchMessages = useCallback(async () => {
    try {
      // Opened before: that history shows at once, then the fresh read replaces it.
      const msgs = await cachedFetch(['messaging', 'bubble-dm', conversationId],
        async () => (await messagingService.getMessages(conversationId)).map(toMessage),
        (m) => { setMessages(m); setLMsgs(false) })
      // Keep bubbles still being sent; the fresh list doesn't have them yet.
      setMessages(prev => [...msgs, ...prev.filter(m => m.id.startsWith('optimistic-'))])
    } catch { /* silent */ }
    finally { setLMsgs(false) }
  }, [conversationId])

  useEffect(() => { fetchMessages() }, [fetchMessages])
  // Back from a hidden tab or offline: messages sent meanwhile never arrived live.
  useCatchUp(() => { void fetchMessages() })
  // Opens on your first unread message; after that follows only while you're at the bottom.
  const { scrollToLatest, atLatest } = useStickToBottom(bottomRef, conversationId, [messages, isTyping], {
    ready: !loadingMsgs && myLastReadAt !== undefined, messages, currentUserId, lastReadAt: myLastReadAt,
  })

  const participant = conv?.participants[0]
  // Online status from the app-wide presence channel (not the per-conversation one).
  const isOnline    = !!participant && onlineUserIds.includes(participant.user_id)

  const { broadcastTyping } = useMessagingRealtime({
    currentUserId,
    onMessageUnsent: ({ message_id }) => setMessages(prev => prev.filter(m => m.id !== message_id)),
    conversationId,
    onNewMessage: (raw: MessageRow) => {
      const inc = toMessage(raw)
      setMessages(prev => {
        const match = [...pendingIds.current].find(id => prev.some(m => m.id === id && m.body === inc.body))
        if (match) { pendingIds.current.delete(match); return prev.map(m => m.id === match ? inc : m) }
        if (prev.some(m => m.id === inc.id)) return prev
        return [...prev, inc]
      })
      if (raw.sender_id !== currentUserId) messagingService.markAsRead(conversationId).catch(() => {})
    },
    onReadReceipt: ({ conversation_id, reader_id, last_read_at }) => {
      if (conversation_id !== conversationId) return
      if (reader_id !== currentUserId) setOtherLastReadAt(last_read_at)
    },
    onReactionToggle: payload => setMessages(prev => applyReactionToggle(prev, payload)),
    onTyping: (uid, t) => {
      if (uid !== participant?.user_id) return
      setIsTyping(t)
      if (typingTimer.current) clearTimeout(typingTimer.current)
      if (t) typingTimer.current = setTimeout(() => setIsTyping(false), 3000)
    },
  })

  const handleSend = async (text: string, replyToMessageId?: string, attachmentUrl?: string) => {
    scrollToLatest()
    const body = attachmentUrl && !text ? PHOTO_PLACEHOLDER : text
    const oid = `optimistic-${Date.now()}`
    pendingIds.current.add(oid)
    setMessages(prev => [...prev, {
      id: oid, conversation_id: conversationId, sender_id: currentUserId,
      body, created_at: new Date().toISOString(),
      reply_to: replyTo ? { message_id: replyTo.messageId, content: replyTo.content, sender_id: '' } : null,
      reactions: [],
      attachment_url: attachmentUrl ?? null,
    }])
    setReplyTo(null)
    try {
      setSending(true)
      const saved = await messagingService.sendMessage(conversationId, { content: text, attachment_url: attachmentUrl, reply_to_message_id: replyToMessageId })
      setMessages(prev => prev.map(m => m.id === oid ? toMessage(saved) : m))
      pendingIds.current.delete(oid)
    } catch { pendingIds.current.delete(oid); setMessages(prev => prev.filter(m => m.id !== oid)); return false }
    finally { setSending(false) }
  }

  // Delete for me: the other person keeps the message.
  const handleDelete = async (messageId: string, scope: 'me' | 'everyone' = 'me') => {
    if (messageId.startsWith('optimistic-')) return
    setMessages(prev => prev.filter(m => m.id !== messageId))
    try { await messagingService.deleteMessage(messageId, scope) }
    catch { fetchMessages() }
  }

  const handleReact = async (messageId: string, emoji: string) => {
    setMessages(prev => prev.map(m => {
      if (m.id !== messageId) return m
      const base = m.reactions.filter(r => r.user_id !== currentUserId)
      const cur  = m.reactions.find(r => r.user_id === currentUserId)
      return { ...m, reactions: cur?.emoji === emoji ? base : [...base, { emoji, user_id: currentUserId }] }
    }))
    try { await messagingService.reactToMessage(conversationId, messageId, emoji) }
    catch { fetchMessages() }
  }

  const initials = participant
    ? `${participant.first_name?.[0] ?? '?'}${participant.last_name?.[0] ?? '?'}`.toUpperCase()
    : '??'

  const dateGroups = groupMessagesByDate(messages)

  // On mobile every open chat goes full-screen (like the native app), so only the
  // top-most one is visible — skip rendering the stacked ones underneath it.
  if (isMobile && index !== 0) return null

  return (
    <motion.div
      initial={{ opacity: 0, y: 40, scale: 0.88 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 30, scale: 0.92 }}
      transition={{ type: 'spring', stiffness: 400, damping: 32 }}
      style={isMobile ? { inset: 0, width: '100%', height: '100%' } : { right: rightOffset, width: BUBBLE_W, height: 490 }}
      className={`fixed z-50 flex flex-col overflow-hidden shadow-2xl ${isMobile ? 'inset-0 rounded-none border-0' : 'bottom-0 rounded-t-2xl border border-b-0 border-white/[0.09]'}`}
    >
      {/* Header */}
      <div className="w-full flex items-center gap-2.5 px-3 py-2.5 shrink-0 bg-[var(--color-bg)] border-b border-white/[0.06]">
        <div className="relative shrink-0">
          <div className="w-8 h-8 rounded-full bg-[var(--color-surface-dark)] border border-white/10 flex items-center justify-center">
            {loadingConv ? <Loader2 size={10} className="animate-spin text-white/30" /> : <span className="font-card text-[0.56rem] text-white/75">{initials}</span>}
          </div>
          {isOnline && <span className="absolute bottom-0 right-0 w-2 h-2 rounded-full bg-[var(--color-green)] border-[1.5px] border-[var(--color-bg)]" />}
        </div>

        <div className="flex-1 min-w-0">
          {loadingConv ? (
            <p className="ff-body text-xs text-white/30">Loading…</p>
          ) : (
            <>
              <div className="flex min-w-0 items-center gap-1.5">
                <p className="ff-body text-xs text-white truncate">{participant ? nameWithRole(participant.first_name, participant.last_name, participant.role) : ''}</p>
                <AccountStatusTag status={participant?.account_status} />
              </div>
              <AnimatePresence mode="wait">
                {isTyping ? (
                  <motion.p key="t" initial={{ opacity: 0, y: 2 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="ff-body text-[9px] text-[var(--color-cyan)] flex items-center gap-0.5">
                    <TypingDots />typing…
                  </motion.p>
                ) : (
                  <motion.p key="s" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className={`ff-body text-[9px] ${isOnline ? 'text-[var(--color-green)]' : 'text-white/30'}`}>
                    {isOnline ? 'Active now' : roleLabel(participant?.role)}
                  </motion.p>
                )}
              </AnimatePresence>
            </>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button type="button" onClick={() => minimizeChat(conversationId)} className="p-1.5 rounded-lg hover:bg-white/5 text-white/30 hover:text-white/60 transition-colors" aria-label="Minimize"><Minus size={12} /></button>
          <button type="button" onClick={() => closeChat(conversationId)} className="p-1.5 rounded-lg hover:bg-white/5 text-white/30 hover:text-red-400 transition-colors" aria-label="Close"><X size={12} /></button>
        </div>
      </div>

      {/* Messages */}
      <div className="flex flex-col flex-1 overflow-hidden bg-[var(--color-surface)] min-h-0">
        <div className="flex-1 overflow-y-auto px-3 py-3 min-h-0 [&::-webkit-scrollbar]:w-[3px] [&::-webkit-scrollbar-thumb]:bg-white/10 [&::-webkit-scrollbar-thumb]:rounded-full">
          {loadingMsgs && (
            <div className="flex items-center justify-center h-full">
              <Loader2 size={16} className="animate-spin text-[var(--color-cyan)]/30" />
            </div>
          )}

          {!loadingMsgs && dateGroups.map(({ date, messages: msgs }) => (
            <div key={date}>
              <MessageDateDivider label={date} />
              <ul className="flex flex-col gap-2">
                {msgs.map((msg, i) => {
                  const isMine    = msg.sender_id === currentUserId
                  return (
                    <MessageBubble
                      key={msg.id}
                      message={msg}
                      isMine={isMine}
                      currentUserId={currentUserId}
                      sender={isMine ? undefined : { ...participant!, is_online: isOnline }}
                      showSenderName={msgs[i + 1]?.sender_id !== msg.sender_id}
                      showSeen={isSeen(msg)}
                      onReply={m => setReplyTo({ messageId: m.id, content: m.body, senderName: m.sender_id === currentUserId ? 'You' : participant?.first_name ?? 'Them' })}
                      onReact={handleReact}
                      onDelete={handleDelete}
                      replyToSenderName={msg.reply_to ? (msg.reply_to.sender_id === currentUserId ? 'You' : participant?.first_name ?? 'Them') : undefined}
                      compact
                    />
                  )
                })}
              </ul>
            </div>
          ))}

          <AnimatePresence>
            {isTyping && (
              <div className="mt-3">
                <TypingMessage
                  name={participant ? nameWithRole(participant.first_name, participant.last_name, participant.role) : undefined}
                  initials={initials}
                  compact
                />
              </div>
            )}
          </AnimatePresence>
          <div ref={bottomRef} />
        </div>

        <MessageInput
          onSend={handleSend}
          onTypingChange={broadcastTyping}
          disabled={sending}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
          compact
          draftKey={`dm:${conversationId}`}
          closedNotice={replyClosedNotice(participant)}
        showJumpToLatest={!atLatest} onJumpToLatest={scrollToLatest} />
      </div>
    </motion.div>
  )
}