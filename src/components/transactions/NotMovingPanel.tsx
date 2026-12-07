'use client'

import { useState } from 'react'
import { PhoneCall, MapPinOff, Timer } from 'lucide-react'

import proxyApi, { initCsrf } from '@/lib/api/auth.api'
import { RemarksModal } from '@/components/layout/ReusableModal'
import { writeAccess } from '@/components/layout/ModuleAccess'
import { getApiErrorMessage } from '@/lib/api-error'
import { appToast } from '@/lib/toast'
import { formatDuration } from '@/lib/duration'
import { formatDateTime } from './transaction-format'
import { PALETTE } from '@/lib/palette'

type Kind = 'not_moving' | 'no_location'

const COPY: Record<Kind, { title: string; what: string; placeholder: string }> = {
  not_moving: {
    title:       'Truck not moving',
    what:        'The truck has stayed in one place for 30 minutes or more, away from the pickup point and the drop-offs.',
    placeholder: 'e.g. Lunch break, back on the road by 1:30 PM.',
  },
  no_location: {
    title:       'No location from the truck',
    what:        "The driver's phone has sent no location for 30 minutes or more: a dead battery, no signal or the app closed.",
    placeholder: 'e.g. Phone battery died; driver charging it, still on the way to drop-off 2.',
  },
}

/**
 * Not moving / No location (vehicle-idle.scheduler on the backend): the
 * Operations Manager and Company Administrator are reminded every 30 minutes
 * until the truck moves (or the phone reports again) or someone here marks it
 * Checked after reaching the driver. Checked stops the reminders for this stop
 * only; the card stays, quieter, until the truck moves. The note goes to the
 * audit log; the client never sees any of this.
 */
export default function NotMovingPanel({ bookingId, kind, since, checkedAt, canAct, allowed, onUpdated }: {
  bookingId: string
  kind:      Kind
  /** When the truck stopped, or the last location received. */
  since:     string
  checkedAt: string | null
  /** Operations Manager / Company Administrator, and nobody else is editing the booking. */
  canAct:    boolean
  /** The Booking Management tier allows it. Read Only sees the button disabled. */
  allowed:   boolean
  onUpdated: () => void
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  // Read once per mount; the booking panel keys this card by its mark, so a new stop re-counts.
  const [openedAt]      = useState(() => Date.now())
  const c       = COPY[kind]
  const color   = checkedAt ? PALETTE.yellow : PALETTE.red
  const minutes = Math.max(0, Math.round((openedAt - Date.parse(since)) / 60_000))
  const Icon    = kind === 'no_location' ? MapPinOff : Timer

  async function check(note: string) {
    setBusy(true)
    try {
      await initCsrf()
      await proxyApi.patch(`/admin/assignments/${bookingId}/idle/check`, { kind, note })
      appToast.success('Marked as checked. The reminders stop until the truck stops again.')
      setOpen(false)
      onUpdated()
    } catch (err) {
      appToast.error(getApiErrorMessage(err, 'Could not mark it as checked.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border p-3.5 flex flex-col gap-2.5" style={{ borderColor: `${color}66`, background: `${color}10` }}>
      <div className="flex items-center gap-2">
        <Icon size={16} className="shrink-0" style={{ color }} />
        <h3 className="text-sm font-bold text-white">
          {c.title}{checkedAt ? ' · checked' : ''}
        </h3>
      </div>
      <p className="text-[13px] text-white/85">{c.what}</p>
      <p className="text-[11px] text-white/50">
        {kind === 'no_location' ? 'Last location' : 'Stopped'} {formatDateTime(since)} ({formatDuration(minutes)} ago).{' '}
        {checkedAt
          ? `Checked with the driver ${formatDateTime(checkedAt)}; no more reminders for this stop.`
          : 'The office is reminded every 30 minutes until it moves or you mark it checked. Pause the delivery instead if it cannot go on.'}
      </p>
      {canAct && !checkedAt && (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => setOpen(true)} {...writeAccess(allowed)}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold border border-white/15 text-white/80 [@media(hover:hover)]:hover:text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer">
            <PhoneCall size={13} /> Checked with the driver
          </button>
        </div>
      )}

      <RemarksModal
        open={open}
        tone="approve"
        title="Checked with the driver?"
        description="Stops the reminders until the truck stops again. Your note is kept in the audit log; the client never sees it."
        remarksLabel="What the driver said"
        remarksPlaceholder={c.placeholder}
        confirmLabel={busy ? 'Saving…' : 'Mark checked'}
        cancelLabel="Cancel"
        busy={busy}
        disableBackdropClose={busy}
        onConfirm={(text) => { void check(text) }}
        onCancel={() => { if (!busy) setOpen(false) }}
      />
    </div>
  )
}
