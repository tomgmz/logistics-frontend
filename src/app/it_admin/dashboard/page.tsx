'use client'

import type { ReactNode } from 'react'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ChevronRight, KeyRound, Lock, UserCheck, Users } from 'lucide-react'
import { useLiveTable } from '@/lib/hooks/useLiveTable'
import {
  itAccountsService,
  type AttentionAccount,
  type ItAccountsOverview,
} from '@/lib/services/admin/it-dashboard.service'
import ItAdminHandoverPanel from '@/components/admin/ItAdminHandoverPanel'
import { Skeleton } from '@/components/ui/Skeleton'
import { TruncatedText } from '@/components/ui/TruncatedText'
import { cachedData, storeData } from '@/lib/query/useApiQuery'
import { roleLabel } from '@/lib/roles'
import { maskText } from '@/lib/masked-id'
import { formatDate, formatDateTime } from '@/app/utils/timeFormat'

/**
 * IT Administrator dashboard: an overview of their own module, User Management,
 * and the IT Administrator handover (user 2026-12-01: "just the overview of his
 * own module and the handover function"). Same idea as Okta's admin Overview
 * and the Microsoft 365 admin home: account counts, who is locked, the password
 * resets waiting, and accounts nobody uses. Deliveries and fleet figures belong
 * to the operations roles' dashboards and are no longer shown here.
 *
 *   stat cards ×4
 *   Accounts by role  │ Needs attention
 *   Newest accounts   │
 *   ──────────── IT Administrator handover ────────────
 */

const CARD = 'rounded-[10px] border-[0.5px] border-[#424242] bg-[#1b1b1b] shadow-[0_4px_4px_rgba(0,0,0,0.25)]'
const MODULE = '/it_admin/administrator-management'

const GREEN  = '#3af626'
const YELLOW = '#ffea00'
const CYAN   = '#4df9ed'
const RED    = '#f62626'
const MUTED  = '#818181'

const en = (v: number) => v.toLocaleString('en-PH')
const accountHref = (email: string) => `${MODULE}?account=${maskText('account', email)}`

const REASON: Record<AttentionAccount['reason'], { label: string; color: string }> = {
  locked:             { label: 'Locked',            color: RED    },
  temporarily_locked: { label: 'Locked for now',    color: YELLOW },
  never_signed_in:    { label: 'Never signed in',   color: CYAN   },
  dormant:            { label: 'Not used lately',   color: MUTED  },
}

function reasonDetail(a: AttentionAccount, dormantDays: number): string {
  switch (a.reason) {
    case 'locked':             return 'Too many wrong passwords. Unlock it in User Management.'
    case 'temporarily_locked': return a.since ? `Unlocks by itself at ${formatDateTime(a.since)}` : 'Unlocks by itself shortly'
    case 'never_signed_in':    return a.since ? `Created ${formatDate(a.since)}` : 'Has not signed in yet'
    case 'dormant':            return a.since ? `Last signed in ${formatDate(a.since)} (over ${dormantDays} days)` : `No sign-in for over ${dormantDays} days`
  }
}

function StatCard({ href, icon, color, value, label, hint }: {
  href: string; icon: ReactNode; color: string; value: number; label: string; hint: string
}) {
  return (
    <Link
      href={href}
      className={`${CARD} group flex flex-col gap-4 p-5 outline-none transition-colors focus-visible:border-[#4df9ed] [@media(hover:hover)]:hover:border-[#818181]`}
    >
      <span
        className="flex h-11 w-11 items-center justify-center rounded-xl"
        style={{ color, background: `${color}14`, border: `1px solid ${color}40` }}
      >
        {icon}
      </span>
      <span>
        <span className="block text-2xl font-semibold text-white">{en(value)}</span>
        <span className="mt-1 block text-sm text-[#bdbdbd]">{label}</span>
        <span className="mt-0.5 block text-xs text-[#818181]">{hint}</span>
      </span>
    </Link>
  )
}

function CardHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b-[0.5px] border-[#424242] px-5 py-4">
      <h2 className="text-base font-semibold text-white" style={{ fontFamily: 'var(--font-alegreya-sc)' }}>{title}</h2>
      {action}
    </div>
  )
}

function ModuleLink({ href = MODULE, children }: { href?: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex shrink-0 items-center gap-0.5 text-sm text-[#4df9ed] [@media(hover:hover)]:hover:underline">
      {children}<ChevronRight size={14} />
    </Link>
  )
}

function ByRoleCard({ o }: { o: ItAccountsOverview }) {
  return (
    <section className={`${CARD} min-w-0 overflow-hidden`}>
      <CardHeader title="Accounts by role" action={<ModuleLink>Open User Management</ModuleLink>} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-[#818181]">
              <th className="px-5 py-3 font-medium">Role</th>
              <th className="px-3 py-3 text-right font-medium">Active</th>
              <th className="px-3 py-3 text-right font-medium">Deactivated</th>
              <th className="px-3 py-3 text-right font-medium">Locked</th>
              <th className="px-5 py-3 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {o.by_role.map((r) => (
              <tr key={r.role} className="border-t-[0.5px] border-[#2a2a2a]">
                <td className="px-5 py-3 font-semibold text-white">{roleLabel(r.role)}</td>
                <td className="px-3 py-3 text-right" style={{ color: r.active ? GREEN : MUTED }}>{en(r.active)}</td>
                <td className="px-3 py-3 text-right" style={{ color: r.deactivated ? YELLOW : MUTED }}>{en(r.deactivated)}</td>
                <td className="px-3 py-3 text-right" style={{ color: r.locked ? RED : MUTED }}>{en(r.locked)}</td>
                <td className="px-5 py-3 text-right font-semibold text-white">{en(r.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function AttentionCard({ o }: { o: ItAccountsOverview }) {
  const more = o.attention_total - o.attention.length
  return (
    <section className={`${CARD} flex min-w-0 flex-col overflow-hidden`}>
      <CardHeader title="Needs attention" action={o.attention_total > 0 ? <span className="text-sm text-[#818181]">{en(o.attention_total)}</span> : undefined} />
      {o.attention.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-[#818181]">
          Every account is signing in normally. Nothing is locked or unused.
        </p>
      ) : (
        <ul className="divide-y-[0.5px] divide-[#2a2a2a]">
          {o.attention.map((a) => {
            const r = REASON[a.reason]
            return (
              <li key={a.user_id}>
                <Link
                  href={accountHref(a.email)}
                  className="flex items-center gap-3 px-5 py-3 outline-none focus-visible:bg-white/5 [@media(hover:hover)]:hover:bg-white/5"
                >
                  <div className="min-w-0 flex-1">
                    <TruncatedText className="block font-semibold text-[#4df9ed]">{a.name}</TruncatedText>
                    <TruncatedText className="block text-xs text-[#bdbdbd]">{`${roleLabel(a.role)} · ${reasonDetail(a, o.totals.dormant_days)}`}</TruncatedText>
                  </div>
                  <span
                    className="shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium"
                    style={{ color: r.color, background: `${r.color}14`, border: `1px solid ${r.color}40` }}
                  >
                    {r.label}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      {more > 0 && (
        <div className="mt-auto border-t-[0.5px] border-[#424242] px-5 py-3">
          <ModuleLink>{`${en(more)} more in User Management`}</ModuleLink>
        </div>
      )}
    </section>
  )
}

function RecentCard({ o }: { o: ItAccountsOverview }) {
  return (
    <section className={`${CARD} min-w-0 overflow-hidden`}>
      <CardHeader title="Newest accounts" />
      {o.recent.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-[#818181]">No accounts yet.</p>
      ) : (
        <ul className="divide-y-[0.5px] divide-[#2a2a2a]">
          {o.recent.map((u) => (
            <li key={u.user_id}>
              <Link
                href={accountHref(u.email)}
                className="flex items-center gap-3 px-5 py-3 outline-none focus-visible:bg-white/5 [@media(hover:hover)]:hover:bg-white/5"
              >
                <div className="min-w-0 flex-1">
                  <TruncatedText className="block font-semibold text-[#4df9ed]">{u.name}</TruncatedText>
                  <TruncatedText className="block text-xs text-[#bdbdbd]">{roleLabel(u.role)}</TruncatedText>
                </div>
                <span className="shrink-0 text-right text-xs text-[#818181]">
                  {u.created_at ? `Added ${formatDate(u.created_at)}` : ''}
                  <span className="block">{u.last_login_at ? `Last sign-in ${formatDate(u.last_login_at)}` : 'Not signed in yet'}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-3 3xl:gap-4" aria-busy="true" aria-label="Loading dashboard">
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4 3xl:gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className={`${CARD} space-y-4 p-5`}>
            <Skeleton className="h-11 w-11 rounded-xl" />
            <Skeleton className="h-7 w-16" />
            <Skeleton className="h-3.5 w-32" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-12 3xl:gap-4">
        <div className={`${CARD} space-y-4 p-5 xl:col-span-7`}>
          <Skeleton className="h-4 w-40" />
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
        </div>
        <div className={`${CARD} space-y-4 p-5 xl:col-span-5`}>
          <Skeleton className="h-4 w-36" />
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
        </div>
      </div>
    </div>
  )
}

const CACHE_KEY = ['page', 'it-dashboard|accounts'] as const

export default function ItAdminDashboard() {
  const [overview, setOverview] = useState<ItAccountsOverview | null>(null)
  const [loading, setLoading]   = useState(true)
  const [error, setError]       = useState<string | null>(null)

  const load = useCallback(async () => {
    // Show the last copy at once (read after mount, so the server render matches).
    const cached = cachedData<ItAccountsOverview>(CACHE_KEY)
    if (cached) setOverview((cur) => cur ?? cached)
    setLoading(true)
    try {
      const data = await itAccountsService.getOverview()
      storeData(CACHE_KEY, data)
      setOverview(data)
      setError(null)
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } }; message?: string }
      setError(err.response?.data?.message ?? err.message ?? 'Failed to load the dashboard')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  // Accounts are added, locked and unlocked; reset requests arrive and are sent.
  useLiveTable(['live:users', 'live:password_resets'], load, { debounceMs: 2_000 })

  const t = overview?.totals

  return (
    // The dashboard shell clips its content area (overflow-hidden), so the page
    // owns its scroll: fill that area and scroll inside it.
    <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden bg-[#0a0a0a] text-white">
      <div className="flex w-full flex-col gap-3 px-3 py-3 sm:px-4 lg:px-5 lg:pt-3 lg:pb-4 3xl:gap-4 3xl:px-6 3xl:pb-5">

        {error && (
          <div className="rounded-xl border border-[#f62626]/30 bg-[#f62626]/10 px-4 py-2.5 text-sm text-[#f62626]">
            {error}
          </div>
        )}

        {!overview || !t ? (
          loading && <DashboardSkeleton />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4 3xl:gap-4">
              <StatCard href={MODULE} icon={<Users size={22} />} color={CYAN} value={t.accounts}
                label="Staff accounts" hint="Company Administrators, General Manager, Operations and Fleet Managers" />
              <StatCard href={MODULE} icon={<UserCheck size={22} />} color={GREEN} value={t.active}
                label="Active" hint={t.deactivated ? `${en(t.deactivated)} deactivated` : 'None deactivated'} />
              <StatCard href={MODULE} icon={<Lock size={22} />} color={t.locked ? RED : MUTED} value={t.locked}
                label="Locked" hint="Too many wrong passwords" />
              <StatCard href={`${MODULE}?tab=password-resets`} icon={<KeyRound size={22} />} color={t.resets_waiting ? YELLOW : MUTED}
                value={t.resets_waiting} label="Password resets waiting" hint="In your reset queue" />
            </div>

            <div className="grid grid-cols-1 gap-3 xl:grid-cols-12 3xl:gap-4">
              <div className="flex min-w-0 flex-col gap-3 xl:col-span-7 3xl:gap-4">
                <ByRoleCard o={overview} />
                <RecentCard o={overview} />
              </div>
              <div className="flex min-w-0 xl:col-span-5 [&>section]:flex-1">
                <AttentionCard o={overview} />
              </div>
            </div>
          </>
        )}

        <ItAdminHandoverPanel />
      </div>
    </div>
  )
}
