'use client'

import { useEffect, useState, useRef, useCallback } from 'react'
import AccountStatusTag from './AccountStatusTag'
import { motion, AnimatePresence } from 'framer-motion'
import { X, Search, Loader2, Users, Expand } from 'lucide-react'
import { matchesPersonSearch, nameWithRole } from '@/lib/roles'
import { useRouter } from 'next/navigation'
import { useMessengerStore } from '@/lib/store/messenger.store'
import { useAuthStore } from '@/lib/store/auth.store'
import { messagingService } from '@/lib/services/messaging.service'
import type { MessageRow } from '@/lib/services/messaging.service'
import { useMessagingRealtime } from '@/lib/hooks/useMessagingRealtime'
import { useGlobalPresence } from '@/lib/hooks/useGlobalPresence'
import { useIsMobile } from '@/lib/hooks/useIsMobile'
import { toConversation, toGroup } from '@/app/types/messaging/messaging.types'
import { formatConversationTime } from '@/app/utils/messaging.utils'
import type { Conversation, Group } from '@/app/types/messaging/messaging.types'
import { cachedData, storeData } from '@/lib/query/useApiQuery'
import { useCatchUp, useLiveIds } from '@/lib/hooks/useLiveTable'
import SearchClearButton from '@/components/ui/SearchClearButton'
import { Tip } from '@/components/ui/tooltip'

type Tab = 'All' | 'Unread'
type PanelItem =
  | { kind: 'dm';    data: Conversation; lastAt: string }
  | { kind: 'group'; data: Group;        lastAt: string }

export default function MessengerFloatingPanel() {
  const { isPanelOpen, closePanel, openChat, openGroupChat, setTotalUnread, incrementUnread, decrementUnread } = useMessengerStore()
  const { user }        = useAuthStore()
  const currentUserId   = user?.user_id ?? ''
  const panelRef        = useRef<HTMLDivElement>(null)
  const router          = useRouter()
  const isMobile        = useIsMobile()
  const onlineUserIds   = useGlobalPresence(currentUserId)

  const [conversations, setConversations] = useState<Conversation[]>([])
  const [groups, setGroups]               = useState<Group[]>([])
  const [loading, setLoading]             = useState(false)
  const [search, setSearch]               = useState('')
  const [tab, setTab]                     = useState<Tab>('All')

  const fetchAll = useCallback(async () => {
    // Opened before: show the last lists at once (TanStack Query cache).
    const cached = cachedData<{ convs: Conversation[]; grps: Group[] }>(['messaging', 'panel'])
    if (cached) { setConversations(cached.convs); setGroups(cached.grps) } else setLoading(true)
    try {
      const [rawConvs, rawGroups] = await Promise.all([
        messagingService.getConversations(),
        messagingService.getGroups(),
      ])
      const convs  = rawConvs.map(toConversation)
      const grps   = rawGroups.map(toGroup)
      storeData(['messaging', 'panel'], { convs, grps })
      setConversations(convs)
      setGroups(grps)
      const pendingInvites = grps.filter(g => g.my_status === 'pending').length
      setTotalUnread(
        convs.reduce((s, c) => s + c.unread_count, 0) +
        grps.reduce((s, g)  => s + g.unread_count,  0) +
        pendingInvites
      )
    } catch { /* silent */ }
    finally { setLoading(false) }
  }, [setTotalUnread])

  useEffect(() => { if (isPanelOpen) fetchAll() }, [isPanelOpen, fetchAll])
  // Back from a hidden tab or offline: changes made meanwhile never arrived live.
  useCatchUp(() => { void fetchAll() }, { enabled: isPanelOpen })
  // A person was archived, deactivated or restored: their tag follows live.
  // Only for people shown here: other user edits (passkeys, profiles) skip it.
  useLiveIds(['live:users'], (ids) => {
    const shown = conversations.some(c => c.participants.some(p => ids.has(p.user_id)))
      || groups.some(g => g.members.some(m => ids.has(m.user_id)))
    if (shown) void fetchAll()
  }, { enabled: isPanelOpen })

  // Real-time updates in panel
  useMessagingRealtime({
    currentUserId,
    onNewMessage: (raw: MessageRow) => {
      const isMyMessage = raw.sender_id === currentUserId
      const existing = conversations.find(c => c.id === raw.conversation_id)
      if (!existing) { fetchAll(); return }
      setConversations(prev => prev.map(c => c.id !== raw.conversation_id ? c : {
        ...c,
        last_message: { message_id: raw.message_id, body: raw.content, created_at: raw.sent_at, sender_id: raw.sender_id },
        unread_count: isMyMessage ? 0 : c.unread_count + 1,
      }))
      if (isMyMessage) {
        if (existing.unread_count > 0) decrementUnread(existing.unread_count)
      } else {
        incrementUnread()
      }
    },
    onGroupMessage: (raw) => {
      const isMyMessage = raw.sender_id === currentUserId
      const existing = groups.find(g => g.id === raw.group_id)
      if (!existing) { fetchAll(); return }
      setGroups(prev => prev.map(g => g.id !== raw.group_id ? g : {
        ...g,
        last_message: { message_id: raw.message_id, body: raw.content, created_at: raw.sent_at, sender_id: raw.sender_id },
        unread_count: isMyMessage ? 0 : g.unread_count + 1,
      }))
      if (isMyMessage) {
        if (existing.unread_count > 0) decrementUnread(existing.unread_count)
      } else {
        incrementUnread()
      }
    },
    // A fresh group invite (no message yet) — refresh so it shows in the list.
    onGroupInvite: () => fetchAll(),
    // Previews follow a rename, member change or unsent message.
    onGroupUpdated: () => fetchAll(),
    onMessageUnsent: () => fetchAll(),
  })

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) closePanel()
    }
    if (isPanelOpen) document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [isPanelOpen, closePanel])

  const unified: PanelItem[] = [
    ...conversations.map(c => ({ kind: 'dm'    as const, data: c, lastAt: c.last_message?.created_at ?? '' })),
    ...groups.map(g       => ({ kind: 'group'  as const, data: g, lastAt: g.last_message?.created_at ?? g.created_at })),
  ].sort((a, b) => b.lastAt.localeCompare(a.lastAt))

  const filtered = unified.filter(item => {
    const matches = item.kind === 'dm'
      ? matchesPersonSearch(search, item.data.participants[0])
      : item.data.name.toLowerCase().includes(search.trim().toLowerCase())
    return matches && (tab === 'All' || item.data.unread_count > 0)
  })

  return (
    <AnimatePresence>
      {isPanelOpen && (
        <motion.div
          ref={panelRef}
          key="panel"
          initial={{ opacity: 0, y: -8, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -8, scale: 0.96 }}
          transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
          className={`ff-darker fixed z-50 bg-[var(--color-bg)] shadow-2xl overflow-hidden flex flex-col ${
            isMobile
              ? 'inset-0 w-full h-full max-h-none rounded-none border-0'
              : 'top-[88px] right-4 w-[340px] max-h-[520px] border border-white/[0.08] rounded-2xl'
          }`}
        >
          {/* Header */}
          <div className="px-4 pt-4 pb-2 flex items-center justify-between shrink-0">
            <h3 className="font-spartan text-white text-sm tracking-[0.15em] uppercase">Chats</h3>
            <div className="flex items-center gap-1">
              <Tip label="Open full Messages"><button type="button" onClick={() => { closePanel(); router.push('/messages') }} aria-label="Open full Messages" className="p-1.5 rounded-lg hover:bg-white/5 text-white/40 hover:text-white transition-colors">
                <Expand size={14} />
              </button></Tip>
              <button type="button" onClick={closePanel} className="p-1.5 rounded-lg hover:bg-white/5 text-white/40 hover:text-white transition-colors">
                <X size={14} />
              </button>
            </div>
          </div>

          {/* Search */}
          <div className="px-3 pb-2 shrink-0">
            <div className="relative">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/25 pointer-events-none" />
              <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search" aria-label="Search"
                className="w-full bg-white/[0.04] border border-white/[0.07] rounded-xl pl-9 pr-9 py-2 ff-body text-xs text-white placeholder:text-white/20 focus:outline-none focus:border-[var(--color-cyan)]/30 transition-colors" />
              <SearchClearButton value={search} onClear={() => setSearch('')} />
            </div>
          </div>

          {/* Tabs */}
          <div className="px-3 pb-2 flex items-center gap-1.5 shrink-0">
            {(['All', 'Unread'] as Tab[]).map(t => (
              <button key={t} type="button" onClick={() => setTab(t)}
                className={`ff-body text-xs px-3 py-1 rounded-full transition-colors ${tab === t ? 'bg-[var(--color-cyan)]/12 text-[var(--color-cyan)] border border-[var(--color-cyan)]/20' : 'text-white/40 hover:bg-white/5 hover:text-white/60'}`}>
                {t}
              </button>
            ))}
          </div>

          <div className="sep-x-cyan mx-3 mb-1 shrink-0" />

          {/* List */}
          <div className="flex-1 overflow-y-auto px-2 pb-2 [&::-webkit-scrollbar]:w-[3px] [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-white/10 [&::-webkit-scrollbar-thumb]:rounded-full hover:[&::-webkit-scrollbar-thumb]:bg-white/20">
            {loading ? (
              <div className="flex items-center justify-center py-10"><Loader2 size={16} className="animate-spin text-[var(--color-cyan)]/40" /></div>
            ) : filtered.length === 0 ? (
              <p className="ff-body text-white/20 text-xs text-center py-10">{search ? 'No results found' : 'No conversations yet'}</p>
            ) : (
              filtered.map(item =>
                item.kind === 'dm' ? (
                  <PanelDmItem key={`dm-${item.data.id}`} conv={item.data} currentUserId={currentUserId}
                    isOnline={onlineUserIds.includes(item.data.participants[0]?.user_id)}
                    onSelect={() => { openChat(item.data.id, item.data.unread_count); closePanel() }} />
                ) : (
                  <PanelGroupItem key={`group-${item.data.id}`} group={item.data}
                    onSelect={() => { openGroupChat(item.data.id, item.data.unread_count); closePanel() }} />
                )
              )
            )}
          </div>

          {/* Footer */}
          <div className="px-4 py-2.5 border-t border-white/[0.05] shrink-0">
            <button type="button" onClick={() => { closePanel(); router.push('/messages') }}
              className="ff-body text-[11px] text-[var(--color-cyan)]/60 hover:text-[var(--color-cyan)] transition-colors text-center w-full">
              See all
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function PanelDmItem({ conv, currentUserId, isOnline, onSelect }: { conv: Conversation; currentUserId: string; isOnline: boolean; onSelect: () => void }) {
  const p        = conv.participants[0]
  const initials = `${p.first_name?.[0] ?? '?'}${p.last_name?.[0] ?? '?'}`.toUpperCase()
  const last     = conv.last_message
  const hasUnread= conv.unread_count > 0

  return (
    <motion.button whileHover={{ backgroundColor: 'rgba(255,255,255,0.04)' }} whileTap={{ scale: 0.98 }}
      onClick={onSelect} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors">
      <div className="relative shrink-0">
        <div className="w-10 h-10 rounded-full bg-[var(--color-surface-dark)] border border-white/10 flex items-center justify-center">
          <span className="font-card text-[0.65rem] text-white/75">{initials}</span>
        </div>
        {isOnline && <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-[var(--color-green)] border-2 border-[var(--color-bg)]" />}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className={`ff-body text-[13px] truncate ${hasUnread ? 'text-white' : 'text-white/65'}`}>{nameWithRole(p.first_name, p.last_name, p.role)}</span>
            <AccountStatusTag status={p.account_status} />
          </span>
          {last && <span className="ff-body text-[10px] text-white/22 shrink-0">{formatConversationTime(last.created_at)}</span>}
        </div>
        <div className="flex items-center gap-1.5">
          <p className={`ff-body text-[11px] truncate flex-1 ${hasUnread ? 'text-white/55' : 'text-white/22'}`}>
            {last?.sender_id === currentUserId && <span className="text-[var(--color-cyan)]/50">You: </span>}
            {last?.body ?? ''}
          </p>
          {hasUnread && (
            <span className="shrink-0 w-4 h-4 rounded-full bg-[var(--color-cyan)] flex items-center justify-center">
              <span className="ff-body text-[9px] font-bold text-[var(--color-bg)]">{conv.unread_count > 9 ? '9+' : conv.unread_count}</span>
            </span>
          )}
        </div>
      </div>
    </motion.button>
  )
}

function PanelGroupItem({ group, onSelect }: { group: Group; onSelect: () => void }) {
  const last      = group.last_message
  const hasUnread = group.unread_count > 0
  const isPending = group.my_status === 'pending'

  return (
    <motion.button whileHover={{ backgroundColor: 'rgba(255,255,255,0.04)' }} whileTap={{ scale: 0.98 }}
      onClick={onSelect} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors">
      <div className="relative shrink-0">
        <div className="w-10 h-10 rounded-full bg-[var(--color-surface-dark)] border border-white/10 flex items-center justify-center">
          <Users size={15} className="text-white/50" />
        </div>
        {isPending && <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-amber-400 border-2 border-[var(--color-bg)]" />}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span className={`ff-body text-[13px] truncate ${hasUnread ? 'text-white' : 'text-white/65'}`}>{group.name}</span>
          {last && <span className="ff-body text-[10px] text-white/22 shrink-0">{formatConversationTime(last.created_at)}</span>}
        </div>
        <div className="flex items-center gap-1.5">
          <p className={`ff-body text-[11px] truncate flex-1 ${hasUnread ? 'text-white/55' : 'text-white/22'}`}>
            {isPending ? <span className="text-amber-400/70">Invite pending</span>
              : last?.body ?? <span className="text-white/20 italic">{group.members.filter(m => m.status === 'accepted').length} members</span>}
          </p>
          {hasUnread && (
            <span className="shrink-0 w-4 h-4 rounded-full bg-[var(--color-cyan)] flex items-center justify-center">
              <span className="ff-body text-[9px] font-bold text-[var(--color-bg)]">{group.unread_count > 9 ? '9+' : group.unread_count}</span>
            </span>
          )}
        </div>
      </div>
    </motion.button>
  )
}