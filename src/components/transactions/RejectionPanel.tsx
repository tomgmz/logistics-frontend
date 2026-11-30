'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Pencil, XCircle } from 'lucide-react'

import type { BookingWithRelations } from '@/lib/types/booking-relations'
import { bookingService } from '@/lib/services/client/booking.service'
import { isAwaitingResubmit, isOpenRejection, MAX_RESUBMISSIONS } from '@/lib/booking-resubmit'
import { useBookingClosed } from '@/lib/contract-status'
import { getApiErrorMessage } from '@/lib/api-error'
import { appToast } from '@/lib/toast'
import { bookingQuery } from '@/lib/booking-url'
import { BORDER_C, CYAN, ERROR, MUTED } from './transaction-theme'

/**
 * A booking 8338 turned down is the client's to act on: correct it and send it
 * back for review (Edit & Resubmit opens the booking wizard filled in with it),
 * or cancel it for good.
 *
 * Once it was resubmitted MAX_RESUBMISSIONS times the rejection is final (user
 * 2026-11-30): the notice still shows, with no buttons — neither resubmitting
 * nor cancelling is left to do. Renders nothing for any other booking.
 * `compact` is the dashboard's Needs Your Attention row (buttons only).
 */
export default function RejectionPanel({ booking, onUpdated, compact = false }: {
  booking:   BookingWithRelations
  onUpdated: (next: BookingWithRelations) => void
  compact?:  boolean
}) {
  const [busy,       setBusy]       = useState(false)
  const [confirming, setConfirming] = useState(false)
  // Contract ended: cancelling still works, resubmitting does not.
  const bookingClosed = useBookingClosed()

  if (!isOpenRejection(booking)) return null

  const bookingId = booking.booking_id as string
  const reason    = booking.rejection_reason as string | null | undefined
  const byGm      = booking.gm_status === 'rejected'
  // Already resubmitted the most times allowed: the rejection is final.
  const limitReached = !isAwaitingResubmit(booking)
  if (limitReached && compact) return null

  async function close() {
    setBusy(true)
    try {
      const next = await bookingService.closeRejectedBooking(bookingId)
      appToast.success('Booking cancelled.')
      setConfirming(false)
      onUpdated(next)
    } catch (err) {
      appToast.error(getApiErrorMessage(err, 'Could not cancel the booking.'))
    } finally {
      setBusy(false)
    }
  }

  const btn = compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-2 text-xs'

  const actions = confirming ? (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[11px] text-white/80">Cancel this booking for good?</span>
      <button type="button" disabled={busy} onClick={() => void close()}
        className={`rounded-lg font-bold disabled:opacity-40 cursor-pointer ${btn}`}
        style={{ background: ERROR, color: '#000' }}>
        {busy ? 'Cancelling…' : 'Yes, cancel it'}
      </button>
      <button type="button" disabled={busy} onClick={() => setConfirming(false)}
        className={`rounded-lg border font-bold text-white/70 cursor-pointer ${btn}`}
        style={{ borderColor: BORDER_C }}>
        Keep it
      </button>
    </div>
  ) : (
    <div className="flex flex-wrap gap-2">
      {!bookingClosed && (
        <Link href={`/client/booking${bookingQuery({ booking_id: bookingId, reference_number: booking.reference_number as string | null | undefined }, 'resubmit')}`}
          className={`inline-flex items-center gap-1.5 rounded-lg font-bold ${btn}`}
          style={{ background: CYAN, color: '#000' }}>
          <Pencil size={compact ? 12 : 14} /> Edit &amp; Resubmit
        </Link>
      )}
      <button type="button" onClick={() => setConfirming(true)}
        className={`inline-flex items-center gap-1.5 rounded-lg border font-bold cursor-pointer ${btn}`}
        style={{ borderColor: `${ERROR}66`, color: ERROR }}>
        <XCircle size={compact ? 12 : 14} /> Cancel Booking
      </button>
    </div>
  )

  if (compact) return actions

  return (
    <div className="rounded-xl border p-4 flex flex-col gap-3"
      style={{ borderColor: `${ERROR}55`, background: `${ERROR}0d` }}>
      <div className="flex items-center gap-2">
        <XCircle size={16} style={{ color: ERROR }} />
        <h3 className="text-sm font-bold text-white">
          This booking was not approved{byGm ? ' by the General Manager' : ''}
        </h3>
      </div>
      <div className="flex flex-col gap-1">
        {reason && <p className="text-[13px] text-white/85 whitespace-pre-wrap">Reason: {reason}</p>}
        <span className="text-[11px]" style={{ color: MUTED }}>
          {limitReached
            ? `This booking was already resubmitted ${MAX_RESUBMISSIONS} times, the most allowed, so this rejection is final. Make a new booking if you still need the delivery.`
            : 'Edit the booking details and resubmit it for another review, or cancel it if you no longer need it.'}
        </span>
      </div>
      {!limitReached && actions}
    </div>
  )
}
