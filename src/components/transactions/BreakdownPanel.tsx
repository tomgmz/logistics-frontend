'use client'

import { useState } from 'react'
import { PauseCircle, Truck, Wrench } from 'lucide-react'

import proxyApi, { initCsrf } from '@/lib/api/auth.api'
import { pauseService, type PauseReason } from '@/lib/services/admin/pause.service'
import { RemarksModal } from '@/components/layout/ReusableModal'
import { writeAccess } from '@/components/layout/ModuleAccess'
import { getApiErrorMessage } from '@/lib/api-error'
import { appToast } from '@/lib/toast'
import { formatDateTime } from './transaction-format'
import { PALETTE } from '@/lib/palette'

const RED = PALETTE.red

/** Per incident type: the words, the pause reason the client sees, and whether it is about the vehicle. */
const KINDS: Record<string, {
  what: string; What: string; phrase: string; vehicle: boolean
  pauseReason: PauseReason; clientSees: string; placeholder: string
}> = {
  vehicle_breakdown: { what: 'breakdown', What: 'Breakdown', phrase: 'a breakdown', vehicle: true,
    pauseReason: 'vehicle_breakdown', clientSees: 'a vehicle breakdown', placeholder: 'e.g. Flat tyre changed on the spot; driver continuing.' },
  accident: { what: 'accident', What: 'Accident', phrase: 'an accident', vehicle: true,
    pauseReason: 'accident', clientSees: 'an accident', placeholder: 'e.g. Minor scrape, vehicle checked; driver continuing.' },
  health_emergency: { what: 'health emergency', What: 'Health emergency', phrase: 'a health emergency', vehicle: false,
    pauseReason: 'other', clientSees: '"Other" (your note is not shown to them)', placeholder: 'e.g. Driver felt better after resting; continuing with the office\'s OK.' },
  security_threat: { what: 'security threat', What: 'Security threat', phrase: 'a security threat', vehicle: false,
    pauseReason: 'other', clientSees: '"Other" (your note is not shown to them)', placeholder: 'e.g. Area cleared by the police; driver continuing.' },
}

/**
 * The driver reported something the trip can't continue from (`kind`: a
 * breakdown, an accident, a health emergency or a security threat), and the office
 * hasn't decided yet. Only the Company Administrator and the Operations Manager
 * pause a delivery (a pause tells the client), so nothing is paused for them —
 * this puts the decision one tap away:
 *
 *   Pause for breakdown    (or accident) the note pre-filled with the driver's words; Replace
 *                          crew unlocks once paused
 *   Truck is moving again  fixed on the spot (or a wrong report); stops the
 *                          reminders. The vehicle stays on hold until inspected.
 *
 * The office is reminded every 15 minutes until one of them is done.
 */
export default function BreakdownPanel({ bookingId, reportedAt, kind, note, canAct, allowed, onUpdated }: {
  bookingId:  string
  reportedAt: string
  /** bookings.breakdown_kind; null (a flag from before it existed) reads as a breakdown. */
  kind:       string | null
  note:       string | null
  /** Operations Manager / Company Administrator, and nobody else is editing the booking. */
  canAct:     boolean
  /** The Booking Management tier allows it. Read Only sees the buttons disabled. */
  allowed:    boolean
  onUpdated:  () => void
}) {
  const [pausing,    setPausing]    = useState(false)
  const [dismissing, setDismissing] = useState(false)
  const [busy,       setBusy]       = useState(false)

  // What the driver reported. Only a breakdown or an accident is about the
  // vehicle; a health emergency or a security threat pauses as "Other" (the
  // client sees only that) and is about the driver, not the truck.
  const k = KINDS[kind ?? ''] ?? KINDS.vehicle_breakdown

  async function pause(text: string) {
    setBusy(true)
    try {
      await pauseService.pause(bookingId, k.pauseReason, text)
      appToast.success(`Delivery paused for the ${k.what}. The client and the driver have been told.`)
      setPausing(false)
      onUpdated()
    } catch (err) {
      appToast.error(getApiErrorMessage(err, 'Could not pause the delivery.'))
    } finally {
      setBusy(false)
    }
  }

  async function dismiss(text: string) {
    setBusy(true)
    try {
      await initCsrf()
      await proxyApi.patch(`/admin/assignments/${bookingId}/breakdown/dismiss`, { note: text })
      appToast.success(k.vehicle
        ? `${k.What} closed. The vehicle stays on hold until the Fleet Manager inspects it.`
        : `${k.What} closed. The driver's report stays open in Reports until it is resolved.`)
      setDismissing(false)
      onUpdated()
    } catch (err) {
      appToast.error(getApiErrorMessage(err, `Could not close the ${k.what}.`))
    } finally {
      setBusy(false)
    }
  }

  const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer'

  return (
    <div className="rounded-xl border p-3.5 flex flex-col gap-2.5" style={{ borderColor: `${RED}66`, background: `${RED}10` }}>
      <div className="flex items-center gap-2">
        <Wrench size={16} style={{ color: RED }} />
        <h3 className="text-sm font-bold text-white">Driver reported {k.phrase} · the trip can&apos;t continue</h3>
      </div>
      {note && <p className="text-[13px] text-white/85 whitespace-pre-wrap">{note}</p>}
      <p className="text-[11px] text-white/50">
        Reported {formatDateTime(reportedAt)}. The delivery is not paused yet. Pause it to replace the {k.vehicle ? 'vehicle' : 'driver'} or set a continuation date, or close this if the trip is continuing.
      </p>
      {canAct && (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => setPausing(true)} {...writeAccess(allowed)}
            className={btn} style={{ background: PALETTE.yellow, color: '#000' }}>
            <PauseCircle size={13} /> {k.vehicle ? `Pause for ${k.what}` : 'Pause delivery'}
          </button>
          <button type="button" disabled={busy} onClick={() => setDismissing(true)} {...writeAccess(allowed)}
            className={`${btn} border border-white/15 text-white/80 [@media(hover:hover)]:hover:text-white`}>
            <Truck size={13} /> {k.vehicle ? 'Truck is moving again' : 'Trip is continuing'}
          </button>
        </div>
      )}

      {/* Mounted on open, so the note starts as the driver's words each time. */}
      {pausing && (
        <RemarksModal
          open
          title={k.vehicle ? `Pause for the ${k.what}?` : 'Pause the delivery?'}
          description={`The client is told the delivery is paused for ${k.clientSees}. Afterwards you can replace the ${k.vehicle ? 'vehicle' : 'driver'} or set when it continues.`}
          remarksLabel="Note (shown to the driver and the office, not the client)"
          initialRemarks={note ? `${k.What} reported by the driver: ${note}` : `${k.What} reported by the driver.`}
          confirmLabel={busy ? 'Pausing…' : 'Pause delivery'}
          cancelLabel="Cancel"
          busy={busy}
          disableBackdropClose={busy}
          onConfirm={(text) => { void pause(text) }}
          onCancel={() => { if (!busy) setPausing(false) }}
        />
      )}
      <RemarksModal
        open={dismissing}
        tone="approve"
        title={k.vehicle ? 'Truck is moving again?' : 'Trip is continuing?'}
        description={k.vehicle
          ? `Closes this ${k.what} and stops the reminders. The vehicle stays Under Maintenance, if it was put there, until the Fleet Manager inspects it.`
          : `Closes this ${k.what} and stops the reminders. The driver's report stays open in Reports until it is resolved.`}
        remarksLabel="What happened"
        remarksPlaceholder={k.placeholder}
        confirmLabel={busy ? 'Saving…' : `Close ${k.what}`}
        cancelLabel="Cancel"
        busy={busy}
        disableBackdropClose={busy}
        onConfirm={(text) => { void dismiss(text) }}
        onCancel={() => { if (!busy) setDismissing(false) }}
      />
    </div>
  )
}
