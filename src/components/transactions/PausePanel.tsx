'use client'

import { useCallback, useEffect, useState } from 'react'
import { useFormGuard } from '@/lib/hooks/useFormGuard'
import { maskedQuery } from '@/lib/masked-id'
import Link from 'next/link'
import { PauseCircle } from 'lucide-react'
import { CARD_TOGGLE, ToggleBox } from '@/components/ui/accordion'

import { pauseService, pauseReasonLabel, PAUSE_REASON_LABEL, resumeRequestOpen, type BookingPause, type PauseReason } from '@/lib/services/admin/pause.service'
import { useAuthStore } from '@/lib/store/auth.store'
import { getApiErrorMessage } from '@/lib/api-error'
import { appToast } from '@/lib/toast'
import { RemarksModal } from '@/components/layout/ReusableModal'
import { writeAccess } from '@/components/layout/ModuleAccess'
import { formatCallClock } from '@/app/admin/booking-management/DriverCallTime'
import { phDay } from '@/lib/ph-date'
import { formatDateTime } from './transaction-format'
import { MUTED } from './transaction-theme'
import { PALETTE } from '@/lib/palette'
import { codingFlagFor } from '@/lib/number-coding'
import { OFFICE_CLOSE_HOUR, OFFICE_HOURS_LABEL, OFFICE_OPEN_HOUR } from '@/lib/office-hours'
import { MapPointLink } from '@/components/map/LocationMapModal'
import { cachedFetch } from '@/lib/query/useApiQuery'
import { useLiveTable } from '@/lib/hooks/useLiveTable'
import { usePanelSection } from '@/components/ui/PanelReady'
import Dropdown from '@/components/ui/Dropdown'
import DatePicker from '@/components/ui/DatePicker'
import TimePicker from '@/components/ui/TimePicker'
import { InfoTip } from '@/app/admin/booking-management/BookingDetailParts'

/**
 * Staff view of the pauses on one booking: a way to pause a delivery in
 * transit, the pause in force (reason, note, since when, the breakdown report it
 * filed) with a way to end it, and every earlier pause with how long it lasted.
 *
 * Only the Operations Manager and the Company Administrator pause or resume a
 * delivery — never the driver, and not IT (the backend enforces the same).
 *
 * The notes are staff-only — the client is told the reason category and nothing
 * more — so this reads them from the staff endpoint, never from the booking the
 * client also reads.
 *
 * Renders nothing for a booking that was never paused and can't be paused now.
 */

const PAUSE_ROLES = ['admin', 'operations_manager']

const REPORTS_PATH: Record<string, string> = {
  operations_manager: '/operations_admin/reports',
  fleet_manager:      '/fleet_admin/reports',
}

function personName(p: { first_name: string | null; last_name: string | null } | null): string | null {
  const name = [p?.first_name, p?.last_name].filter(Boolean).join(' ').trim()
  return name || null
}

function duration(fromIso: string, toIso: string | null): string {
  const to = toIso ? Date.parse(toIso) : Date.now()
  const minutes = Math.max(0, Math.round((to - Date.parse(fromIso)) / 60000))
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

// 'driver' and 'auto' are older pauses, from before pausing became the office's call.
const ENDED_BY: Record<string, string> = {
  driver: 'Resumed by the driver',
  staff:  'Resumed by the office',
  auto:   'Ended when the driver confirmed a stop',
}

/** "Oct 26, 2026" from YYYY-MM-DD, as a calendar day (no timezone shift). */
function dayLabel(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric',
  })
}

/**
 * What the continuation day changes, re-checked like the original day was at
 * assignment: MMDA number coding for the vehicle on the route, and whether the
 * driver's call time falls outside receiving hours (Mon–Sat, 8 AM–5 PM).
 * Warnings only, as at assignment.
 */
function continuationWarnings(
  date: string, time: string,
  plate: string | null | undefined,
  route: { origin?: string | null; booking_destinations?: Array<{ address?: string | null }> | null } | undefined,
): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return []
  const out: string[] = []
  const coding = route ? codingFlagFor(plate, { ...route, schedule_date: date, call_time: time || null }) : null
  if (coding) {
    out.push(`Number coding: ${plate} is coded on ${coding.day}s in ${coding.cities.join(', ')} (${coding.hours})` +
      (coding.callTimeCoded ? ', and the call time falls inside it.' : '.'))
  }
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  const hour = /^\d{2}:\d{2}/.test(time) ? Number(time.slice(0, 2)) : null
  if (weekday === 0) out.push(`${dayLabel(date)} is a Sunday, outside receiving hours (${OFFICE_HOURS_LABEL}).`)
  else if (hour != null && (hour < OFFICE_OPEN_HOUR || hour >= OFFICE_CLOSE_HOUR)) {
    out.push(`The call time is outside receiving hours (${OFFICE_HOURS_LABEL}).`)
  }
  return out
}

export default function PausePanel({ bookingId, pausedAt, inTransit, canControl, allowed = true, onUpdated, plate, route }: {
  bookingId:  string
  /** The booking's own `paused_at` — a change re-reads the history. */
  pausedAt:   string | null | undefined
  /** Only a delivery in transit can be paused. */
  inTransit:  boolean
  /** The view shows the controls: nobody else is editing. The role is checked here too. */
  canControl: boolean
  /** The Booking Management tier allows it. Read Only sees the controls disabled. */
  allowed?:   boolean
  onUpdated:  () => void
  /** The fleet vehicle's plate, for the number-coding re-check on the new day. */
  plate?:     string | null
  /** Origin and drop-offs, for the same check. */
  route?:     { origin?: string | null; booking_destinations?: Array<{ address?: string | null }> | null }
}) {
  const role = useAuthStore((s) => s.user?.role ?? '')
  const [pauses, setPauses]   = useState<BookingPause[]>([])
  const [showPast, setShowPast] = useState(false)
  const [asking, setAsking]   = useState(false)
  // "Not yet" to the driver's "Ready to continue", while its reason is written.
  const [declining, setDeclining] = useState(false)
  const [pausing, setPausing] = useState(false)
  const [reason, setReason]   = useState<PauseReason | ''>('')
  const [busy, setBusy]       = useState(false)
  // The expected continuation, while it is being set.
  const [planning, setPlanning] = useState(false)
  const [planDate, setPlanDate] = useState('')
  const [planTime, setPlanTime] = useState('')
  // What the plan form opened with: Cancel after a change asks first, and Save
  // asks once more because it notifies the client and the driver (user 2026-11-27).
  const [planStart, setPlanStart] = useState('')
  const planGuard = useFormGuard(planning && `${planDate}|${planTime}` !== planStart)
  const canAct = canControl && PAUSE_ROLES.includes(role)

  const [loaded, setLoaded] = useState(false)
  usePanelSection(!loaded)
  const load = useCallback(async () => {
    try {
      setPauses(await cachedFetch(['booking', bookingId, 'pauses'], () => pauseService.list(bookingId), (p) => { setPauses(p); setLoaded(true) }))
    } catch {
      // Read-only extra; the booking still renders without it.
      setPauses([])
    } finally { setLoaded(true) }
  }, [bookingId])

  useEffect(() => { void load() }, [load, pausedAt])
  // Live: a continuation date or note set by someone else shows at once.
  useLiveTable(['live:bookings'], () => { void load() })

  const open = pauses.find((p) => !p.resumed_at) ?? null

  // While paused: what still stops the vehicle going back on the road (out of
  // service, or an open breakdown / accident report that says the trip can't
  // continue). End Pause stays off until it is fixed or the vehicle replaced;
  // the server refuses it too.
  const [vehicleProblem, setVehicleProblem] = useState<string | null>(null)
  const pauseOpen = !!open
  const checkVehicle = useCallback(async () => {
    try {
      setVehicleProblem(await pauseService.vehicleCheck(bookingId))
    } catch {
      // The server still refuses End Pause on its own; the button just isn't pre-warned.
      setVehicleProblem(null)
    }
  }, [bookingId])
  useEffect(() => { if (pauseOpen) void checkVehicle() }, [pauseOpen, checkVehicle])
  // The Fleet Manager's inspection, a report resolved, or a replaced vehicle clears it live.
  useLiveTable(['live:trucks', 'live:driver_reports', 'live:bookings'], () => { void checkVehicle() }, { enabled: pauseOpen })
  const resumeBlocked = pauseOpen && !!vehicleProblem
  const past = pauses.filter((p) => !!p.resumed_at)
  const canPause = canAct && inTransit && !open && !pausedAt
  if (!open && past.length === 0 && !canPause) return null

  const reportHref = (reportId: string) =>
    `${REPORTS_PATH[role] ?? '/admin/reports'}${maskedQuery('report', reportId)}`

  async function pause(note: string) {
    if (!reason) return
    if (note.length < 3) {
      appToast.error('Say why the delivery is paused (at least 3 characters).')
      return
    }
    setBusy(true)
    try {
      await pauseService.pause(bookingId, reason, note)
      appToast.success('Delivery paused. The driver and the client have been told.')
      setPausing(false)
      setReason('')
      await load()
      onUpdated()
    } catch (err) {
      appToast.error(getApiErrorMessage(err, 'Could not pause the delivery.'))
    } finally {
      setBusy(false)
    }
  }

  // The continuation time came and went with the delivery still paused.
  const continuationAtMs = open?.expected_resume_date && open?.expected_resume_call_time
    ? Date.parse(`${open.expected_resume_date.slice(0, 10)}T${open.expected_resume_call_time.slice(0, 5)}:00+08:00`)
    : null
  const continuationOverdue = continuationAtMs != null && Number.isFinite(continuationAtMs) && continuationAtMs <= Date.now()

  function beginPlan() {
    setPlanDate(open?.expected_resume_date ?? '')
    setPlanTime(open?.expected_resume_call_time?.slice(0, 5) ?? '')
    setPlanStart(`${open?.expected_resume_date ?? ''}|${open?.expected_resume_call_time?.slice(0, 5) ?? ''}`)
    setPlanning(true)
  }

  async function savePlan() {
    if (!planDate || !planTime) {
      appToast.error('Pick the date and the driver\'s call time.')
      return
    }
    setBusy(true)
    try {
      await pauseService.setContinuation(bookingId, planDate, planTime)
      appToast.success('Continuation set. The planned arrival was moved to that day; the client and the driver were told.')
      setPlanning(false)
      await load()
      onUpdated()
    } catch (err) {
      appToast.error(getApiErrorMessage(err, 'Could not set the continuation date.'))
    } finally {
      setBusy(false)
    }
  }

  async function declineRequest(note: string) {
    setBusy(true)
    try {
      await pauseService.declineRequest(bookingId, note)
      appToast.success('Answer sent. The driver was told to keep waiting, with your reason.')
      setDeclining(false)
      await load()
      onUpdated()
    } catch (err) {
      appToast.error(getApiErrorMessage(err, 'Could not send the answer.'))
    } finally {
      setBusy(false)
    }
  }

  async function resume(note: string) {
    setBusy(true)
    try {
      await pauseService.resume(bookingId, note)
      appToast.success('Pause ended. The driver and the client have been told.')
      setAsking(false)
      await load()
      onUpdated()
    } catch (err) {
      appToast.error(getApiErrorMessage(err, 'Could not end the pause.'))
      // Refused for the vehicle: show why on the card and switch the button off.
      setAsking(false)
      void checkVehicle()
    } finally {
      setBusy(false)
    }
  }

  // Figma Pause delivery, five states (user 2026-12-01, 1x screenshots):
  //  1 not paused: "Pause delivery" + (i), the question, the red button.
  //  2 paused, no continuation: since / by, Remarks box, "No continuation date set yet"
  //    + Set continuation date, End Pause.
  //  3 setting it: date + call time boxes, the hint, Cancel / Save and notify.
  //  4 set: the date and call time shown, the hint, Change date.
  //  5 Earlier pauses (n) under End Pause, listing every past pause.
  // End Pause can be pressed at any time (user 2026-12-01); the server still
  // refuses it while the vehicle isn't cleared, and the toast says why.
  const inputBox = 'w-full min-w-0 h-[35px] rounded-[6px] border border-[#424242] bg-[#0a0a0a] px-2.5 text-[10px] font-bold text-white outline-none [color-scheme:dark] disabled:opacity-50'
  const fieldLabel = 'flex flex-col gap-1.5 text-[10px] font-bold text-[#818181] min-w-0'
  const hint = (
    <p className="text-[9px] font-bold leading-snug" style={{ color: MUTED }}>
      The planned arrival moves to that day and call time. The client is told the date and the new expected arrival; the driver the date and the call time, with a reminder an hour before.
    </p>
  )
  const bigButton = 'w-full h-[44px] rounded-[10px] border text-[14px] font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed'
  // Figma booking_panel_updated (2026-12-01): Pause is red, End Pause grey and white.
  const pauseStyle = { background: '#1c0a0a', borderColor: PALETTE.red, color: PALETTE.red }
  const endStyle   = { background: '#2a2a2a', borderColor: '#c4c4c4', color: '#ffffff' }
  // 22px in the design; the invisible ::before gives a finger more to hit.
  const tealSmall = "relative w-full h-[22px] rounded-[3px] border-[0.5px] text-[10px] font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed before:absolute before:-inset-y-2.5 before:inset-x-0 before:content-['']"
  const tealStyle = { background: '#1f3533', borderColor: PALETTE.cyan, color: PALETTE.cyan }
  const redCard = (open || canPause)

  // Figma (user 2026-12-01): "Earlier pauses (n) ⌄" in cyan with no outline,
  // then each pause: the reason in white, then "paused - resumed · Resumed by:
  // name" in grey, dashed rules between them. Alone (no pause running, no Pause
  // button) it keeps the card look so it still reads as a card.
  const earlier = past.length > 0 && (
    <ToggleBox open={showPast} onOpenChange={setShowPast} title={`Earlier pauses (${past.length})`}
      triggerStyle={{ color: PALETTE.cyan }}
      chevronStyle={{ color: PALETTE.cyan }}
      {...(redCard
        ? {
            className:        'border-0 rounded-none',
            triggerClassName: 'flex-none justify-start gap-1.5 px-0 py-1 text-[14px] leading-tight',
            contentClassName: 'px-0 pb-0 pt-1',
          }
        : CARD_TOGGLE)}>
        <ul className="flex flex-col list-none p-0 m-0">
          {past.map((p) => (
            <li key={p.pause_id} className="py-2.5 border-b border-dashed border-[#818181]/60 last:border-b-0 flex flex-col gap-1">
              <span className="text-[10px] font-bold leading-tight text-white whitespace-pre-wrap break-words">
                {pauseReasonLabel(p.reason)}{p.note ? ` · ${p.note}` : ''}
              </span>
              <span className="text-[10px] font-bold leading-tight break-words" style={{ color: MUTED }}>
                {formatDateTime(p.paused_at)} - {formatDateTime(p.resumed_at)}
                {' · '}{p.resumed_via === 'staff' && personName(p.resumer)
                  ? `Resumed by: ${personName(p.resumer)}`
                  : ENDED_BY[p.resumed_via ?? ''] ?? 'Ended'}
              </span>
            </li>
          ))}
        </ul>
    </ToggleBox>
  )

  return (
    <div className={redCard
      ? 'rounded-[10px] border px-[15px] pt-2.5 pb-4 flex flex-col gap-3'
      // Only "Earlier pauses" in it: that box draws the card itself.
      : 'flex flex-col gap-3'}
      style={redCard ? { borderColor: PALETTE.red, background: '#171111' } : undefined}>
      {canPause && (
        <>
          <div className="flex items-center gap-[5px]">
            <PauseCircle size={18} strokeWidth={2} style={{ color: PALETTE.red }} className="shrink-0" />
            <h3 className="flex-1 min-w-0 text-[14px] font-bold leading-[18px]" style={{ color: PALETTE.red }}>Pause delivery</h3>
            <InfoTip text="The driver waits until the office resumes it; only the Operations Manager or the Company Administrator can end a pause. The client sees the reason, not the note." />
          </div>
          <p className="text-[12px] font-bold text-white leading-snug">
            Something stopping the transit (weather, a breakdown, a closed stop)? Pause the delivery.
          </p>
          <button type="button" disabled={busy} onClick={() => setPausing(true)} {...writeAccess(allowed)}
            className={bigButton} style={pauseStyle}>
            Pause delivery
          </button>
        </>
      )}

      {open && (
        <>
          <div className="flex items-start gap-[5px]">
            <PauseCircle size={18} strokeWidth={2} style={{ color: PALETTE.red }} className="shrink-0" />
            <div className="min-w-0">
              <h3 className="text-[14px] font-bold leading-[18px]" style={{ color: PALETTE.red }}>Delivery paused</h3>
              <p className="text-[10px] font-bold leading-tight text-white">
                Since {formatDateTime(open.paused_at)} ({duration(open.paused_at, null)})
                {personName(open.pauser) ? ` · by ${personName(open.pauser)}` : ''}
              </p>
            </div>
          </div>
          <div className="rounded-[6px] bg-[#0a0a0a] px-2 py-1.5 text-[10px] font-bold leading-snug whitespace-pre-wrap break-words">
            <p className="m-0" style={{ color: PALETTE.red }}>Remarks:</p>
            <p className="m-0 mt-1 text-white">{pauseReasonLabel(open.reason)}{open.note ? ` · ${open.note}` : ''}</p>
          </div>
          {(open.latitude != null && open.longitude != null) && (
            <MapPointLink className="text-xs font-bold underline self-start text-[#4DF9ED]"
              point={{ latitude: open.latitude, longitude: open.longitude, label: 'Where the truck was when paused' }}>
              Where the truck was when paused
            </MapPointLink>
          )}
          {open.report_id && (
            <Link href={reportHref(open.report_id)} className="text-xs font-bold underline self-start" style={{ color: PALETTE.orange }}>
              Breakdown report filed — open it in Reports
            </Link>
          )}

          {/* The driver pressed "Ready to continue" on the paused banner. Ending the
              pause (End Pause below) is the yes; "Not yet" keeps it paused with a reason. */}
          {resumeRequestOpen(open) && open.resume_requested_at && (
            <div className="rounded-[15px] border px-3.5 sm:px-4 py-3 flex flex-col gap-2"
              style={{ borderColor: PALETTE.yellow, background: '#262305' }}>
              <h4 className="text-sm font-bold leading-tight" style={{ color: PALETTE.yellow }}>Driver ready to continue</h4>
              <p className="text-xs font-bold leading-snug" style={{ color: MUTED }}>
                {personName(open.requester ?? null) ?? 'The driver'} asked at {formatDateTime(open.resume_requested_at)}
                {' '}({duration(open.resume_requested_at, null)} ago)
              </p>
              {open.resume_request_note && (
                <p className="text-xs font-bold text-white leading-snug whitespace-pre-wrap break-words">
                  &ldquo;{open.resume_request_note}&rdquo;
                </p>
              )}
              <p className="text-xs font-bold leading-snug" style={{ color: MUTED }}>
                {resumeBlocked
                  ? <>The vehicle isn&rsquo;t cleared yet, so the pause can&rsquo;t end. Answer &ldquo;Not yet&rdquo; with a reason for the driver.</>
                  : <>End the pause if it is safe to go, or answer &ldquo;Not yet&rdquo; with a reason for the driver.</>}
              </p>
              {canAct && (
                <button type="button" disabled={busy} onClick={() => setDeclining(true)} {...writeAccess(allowed)}
                  className={tealSmall} style={{ background: 'transparent', borderColor: PALETTE.yellow, color: PALETTE.yellow }}>
                  Not yet
                </button>
              )}
            </div>
          )}
          {!resumeRequestOpen(open) && open.resume_declined_at && (
            <p className="text-xs font-bold leading-snug whitespace-pre-wrap break-words" style={{ color: MUTED }}>
              The driver asked to continue; {personName(open.decliner ?? null) ?? 'the office'} answered &ldquo;Not yet&rdquo; at{' '}
              {formatDateTime(open.resume_declined_at)}{open.resume_decline_note ? `: ${open.resume_decline_note}` : ''}
            </p>
          )}

          {/* When it continues: a date for the client, plus a call time for the driver. */}
          <div className="rounded-[8px] border border-[#424242] bg-[#1b1b1b] px-[11px] py-2.5 flex flex-col gap-2.5">
            {!open.expected_resume_date && (
              <p className="text-[12px] font-bold leading-tight" style={{ color: PALETTE.cyan }}>
                No continuation date set yet — the client sees the delivery date as to be confirmed
              </p>
            )}
            {planning ? (
              <>
                <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3">
                  <div className={fieldLabel}>
                    Continuation date
                    <DatePicker value={planDate} min={phDay(Date.now())} disabled={busy} iconRight
                      placeholder="MM/DD/YYYY" onChange={setPlanDate} className={inputBox} aria-label="Continuation date" />
                  </div>
                  <div className={fieldLabel}>
                    Driver call time
                    <TimePicker value={planTime} disabled={busy} onChange={setPlanTime}
                      className={inputBox} aria-label="Driver call time" />
                  </div>
                </div>
                {continuationWarnings(planDate, planTime, plate, route).map((w) => (
                  <p key={w} className="text-xs font-bold" style={{ color: PALETTE.orange }}>{w}</p>
                ))}
                {hint}
                <div className="flex gap-2.5">
                  <button type="button" disabled={busy} onClick={() => planGuard.requestClose(() => setPlanning(false))}
                    className={tealSmall} style={{ background: 'transparent', borderColor: MUTED, color: MUTED }}>
                    Cancel
                  </button>
                  <button type="button" disabled={busy || !planDate || !planTime} onClick={() => planGuard.confirmSubmit(() => void savePlan(), {
                      title:        'Save the continuation and notify?',
                      description:  `${planDate ? dayLabel(planDate) : ''}, driver call time ${planTime ? formatCallClock(planTime) : ''}. The client and the driver are told.`,
                      confirmLabel: 'Save and notify',
                    })}
                    className={tealSmall} style={tealStyle}>
                    {busy ? 'Saving…' : 'Save and notify'}
                  </button>
                </div>
              </>
            ) : open.expected_resume_date ? (
              <>
                <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3">
                  <div className={fieldLabel}>
                    Continuation date
                    <span className={`${inputBox} flex items-center`}>{dayLabel(open.expected_resume_date.slice(0, 10))}</span>
                  </div>
                  <div className={fieldLabel}>
                    Driver call time
                    <span className={`${inputBox} flex items-center`}>
                      {open.expected_resume_call_time ? formatCallClock(open.expected_resume_call_time) : '—'}
                    </span>
                  </div>
                </div>
                {continuationWarnings(
                  open.expected_resume_date.slice(0, 10), open.expected_resume_call_time?.slice(0, 5) ?? '', plate, route,
                ).map((w) => (
                  <p key={w} className="text-xs font-bold" style={{ color: PALETTE.orange }}>{w}</p>
                ))}
                {continuationOverdue && (
                  <p className="text-xs font-bold" style={{ color: PALETTE.orange }}>
                    That call time has passed and the delivery is still paused. Resume it, or set a new date.
                  </p>
                )}
                {hint}
                {canAct && (
                  <button type="button" disabled={busy} onClick={beginPlan} {...writeAccess(allowed)}
                    className={tealSmall} style={tealStyle}>
                    Change date
                  </button>
                )}
              </>
            ) : canAct && (
              <button type="button" disabled={busy} onClick={beginPlan} {...writeAccess(allowed)}
                className={tealSmall} style={tealStyle}>
                Set continuation date
              </button>
            )}
          </div>

          {resumeBlocked && (
            <div className="rounded-[15px] border px-3.5 sm:px-4 py-3 flex flex-col gap-1"
              style={{ borderColor: PALETTE.orange, background: '#2a1605' }}>
              <h4 className="text-sm font-bold leading-tight" style={{ color: PALETTE.orange }}>Vehicle not cleared to continue</h4>
              <p className="text-xs font-bold text-white leading-snug break-words">{vehicleProblem}</p>
            </div>
          )}

          {canAct && (
            <button type="button" disabled={busy} onClick={() => setAsking(true)} {...writeAccess(allowed)}
              className={bigButton} style={endStyle}>
              {busy ? 'Saving…' : 'End Pause'}
            </button>
          )}
        </>
      )}

      {earlier}

      {planGuard.modal}
      <RemarksModal
        open={pausing}
        title="Pause this delivery?"
        description="The driver is told to wait until the office resumes it; the client sees the reason, not your note."
        remarksLabel="Note for the driver and the office"
        remarksPlaceholder="e.g. Typhoon signal no. 2 on the route — wait at the next safe stop."
        confirmLabel="Pause"
        busy={busy}
        confirmDisabled={!reason}
        onConfirm={(note) => void pause(note)}
        onCancel={() => { setPausing(false); setReason('') }}
      >
        <div className="space-y-1">
          <label htmlFor="pause-reason" className="block text-[11px] font-bold uppercase tracking-wider text-white/50">
            Reason <span className="text-red-400">*</span>
          </label>
          <Dropdown id="pause-reason" value={reason} disabled={busy}
            onChange={(e) => setReason(e.target.value as PauseReason | '')}
            className="w-full rounded-lg border border-white/10 bg-black/30 text-base sm:text-sm text-white/85 px-3 py-2 outline-none disabled:opacity-50">
            <option value="" disabled>Choose a reason</option>
            {(Object.keys(PAUSE_REASON_LABEL) as PauseReason[]).map((k) => (
              <option key={k} value={k} className="bg-[#424242]">{PAUSE_REASON_LABEL[k]}</option>
            ))}
          </Dropdown>
        </div>
      </RemarksModal>

      <RemarksModal
        open={declining}
        title="Keep the delivery paused?"
        description="The driver is told the office answered not yet, with your reason. They can ask again later."
        remarksLabel="Reason for the driver"
        remarksPlaceholder="e.g. Still flooded at the next drop-off — wait for our call."
        confirmLabel="Send"
        busy={busy}
        minRemarks={3}
        minRemarksMessage="Say why the delivery stays paused (at least 3 characters)."
        onConfirm={(note) => void declineRequest(note)}
        onCancel={() => setDeclining(false)}
      />

      <RemarksModal
        open={asking}
        title="End this pause?"
        description="The driver is told the office resumed the delivery, and the client sees it moving again."
        remarksLabel="Note for the driver"
        remarksPlaceholder="e.g. Spoke to the driver — the road is open again."
        confirmLabel="End pause"
        busy={busy}
        onConfirm={(note) => void resume(note)}
        onCancel={() => setAsking(false)}
      />
    </div>
  )
}
