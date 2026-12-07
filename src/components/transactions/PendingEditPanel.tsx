'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Clock, Pencil, XCircle } from 'lucide-react'

import type { BookingWithRelations } from '@/lib/types/booking-relations'
import { isEditablePending } from '@/lib/booking-resubmit'
import { useBookingClosed } from '@/lib/contract-status'
import { bookingQuery } from '@/lib/booking-url'
import { bookingService } from '@/lib/services/client/booking.service'
import { getApiErrorMessage } from '@/lib/api-error'
import { appToast } from '@/lib/toast'
import { CLIENT_CANCEL_NOTE_MAX, CLIENT_CANCEL_REASONS } from '@/lib/client-cancel-reasons'
import ReusableModal from '@/components/layout/ReusableModal'
import Dropdown from '@/components/ui/Dropdown'
import { BORDER_C, CYAN, ERROR, MUTED } from './transaction-theme'

/**
 * A booking still waiting for the General Manager is the client's to change
 * (user 2026-11-27) or cancel (user 2026-12-07). Edit Booking opens the
 * booking wizard filled in with it (`?edit=`), and saving keeps the same
 * number and its place in the queue. Cancel Booking asks for an optional
 * reason (Lalamove / Grab style pick-list) and keeps the booking, marked
 * "Cancelled". Once it is approved or rejected this disappears; the server
 * refuses both then too. Edit is hidden when the contract has ended (no new
 * booking work then); cancelling stays, since it only takes work away.
 */
export default function PendingEditPanel({ booking, onUpdated }: {
  booking:   BookingWithRelations
  onUpdated: (next: BookingWithRelations) => void
}) {
  const bookingClosed = useBookingClosed()
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const [note,   setNote]   = useState('')
  const [busy,   setBusy]   = useState(false)

  if (!isEditablePending(booking)) return null

  const href = `/client/booking${bookingQuery({
    booking_id:       booking.booking_id as string,
    reference_number: booking.reference_number as string | null | undefined,
  }, 'edit')}`

  function closeAsk() {
    if (busy) return
    setAsking(false)
    setReason('')
    setNote('')
  }

  async function cancelBooking() {
    setBusy(true)
    try {
      const next = await bookingService.cancelPendingBooking(booking.booking_id as string, {
        reason: reason || null,
        note:   note.trim() || null,
      })
      appToast.success('Booking cancelled.')
      setAsking(false)
      setReason('')
      setNote('')
      onUpdated(next)
    } catch (err) {
      appToast.error(getApiErrorMessage(err, 'Could not cancel the booking.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
      style={{ borderColor: BORDER_C, background: `${CYAN}0a` }}>
      <div className="flex items-start gap-2 min-w-0">
        <Clock size={16} className="shrink-0 mt-0.5" style={{ color: CYAN }} />
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-white">Waiting for approval</h3>
          <span className="text-[11px]" style={{ color: MUTED }}>
            You can still change or cancel it until it is approved. Once approved, it is final and can no longer be changed or cancelled.
          </span>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {!bookingClosed && (
          <Link href={href}
            className="inline-flex flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold min-h-[40px]"
            style={{ background: CYAN, color: '#000' }}>
            <Pencil size={14} /> Edit Booking
          </Link>
        )}
        <button type="button" onClick={() => setAsking(true)}
          className="inline-flex flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold min-h-[40px] cursor-pointer"
          style={{ borderColor: `${ERROR}66`, color: ERROR }}>
          <XCircle size={14} /> Cancel Booking
        </button>
      </div>

      <ReusableModal
        open={asking}
        title="Cancel this booking?"
        description="It is kept in your Transaction History marked Cancelled, and our team is told. This can't be undone; make a new booking if you need the delivery again."
        confirmLabel={busy ? 'Cancelling…' : 'Yes, cancel it'}
        cancelLabel="Keep it"
        disableBackdropClose={busy}
        onCancel={closeAsk}
        onConfirm={() => { if (!busy) void cancelBooking() }}
      >
        <div className="flex flex-col gap-3 text-left">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-white/80">Reason (optional)</span>
            <Dropdown
              id="client-cancel-reason"
              value={reason}
              disabled={busy}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-lg border bg-black/30 px-3 py-2 text-base sm:text-sm text-white outline-none"
              style={{ borderColor: BORDER_C, colorScheme: 'dark' }}
            >
              <option value="">Choose a reason</option>
              {CLIENT_CANCEL_REASONS.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </Dropdown>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-bold text-white/80">
              {reason === 'other' ? 'Tell us more (optional)' : 'Note (optional)'}
            </span>
            <textarea value={note} disabled={busy} onChange={(e) => setNote(e.target.value)}
              rows={3} maxLength={CLIENT_CANCEL_NOTE_MAX}
              placeholder="Anything our team should know"
              className="w-full rounded-lg border bg-black/30 px-3 py-2 text-base sm:text-sm text-white outline-none placeholder:text-white/30"
              style={{ borderColor: BORDER_C }} />
          </label>
        </div>
      </ReusableModal>
    </div>
  )
}
