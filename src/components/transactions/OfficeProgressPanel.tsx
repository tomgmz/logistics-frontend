'use client'

import { useCallback, useEffect, useState } from 'react'
import { Activity, ChevronDown, MapPin } from 'lucide-react'
import { ToggleBox } from '@/components/ui/accordion'

import proxyApi, { initCsrf } from '@/lib/api/auth.api'
import { tripService, type Trip } from '@/lib/services/admin/trip.service'
import { RemarksModal } from '@/components/layout/ReusableModal'
import { writeAccess } from '@/components/layout/ModuleAccess'
import { getApiErrorMessage } from '@/lib/api-error'
import { appToast } from '@/lib/toast'
import { PALETTE } from '@/lib/palette'
import { useLiveTable } from '@/lib/hooks/useLiveTable'
import { AssetIcon, CARD_CLASS, InfoTip, LockToggle, MUTED } from '@/app/admin/booking-management/BookingDetailParts'
import { formatDateTime } from './transaction-format'
import { usePanelSection } from '@/components/ui/PanelReady'
import Dropdown from '@/components/ui/Dropdown'
import { TruncatedText } from '@/components/ui/TruncatedText'
import StopPickerModal from './StopPickerModal'

const INCIDENTS = [
  { key: 'truck_stolen',   label: 'Truck stolen' },
  { key: 'goods_stolen',   label: 'Goods stolen' },
  { key: 'accident',       label: 'Accident' },
  { key: 'goods_damaged',  label: 'Goods damaged' },
  { key: 'client_refused', label: 'Client refused the delivery' },
  { key: 'other',          label: 'Other' },
] as const

/** `place` is the row title in the Location list; `address` wraps under it. */
type Step =
  | { kind: 'pickup'; id: string; label: string; place: string; address?: string | null }
  | { kind: 'stop';   id: string; label: string; place: string; address?: string | null }
  | { kind: 'return'; id: 'return'; label: string; place: string; address?: string | null }

/** What the driver does at each kind of place (the Activity picker). */
const ACTIVITY: Record<Step['kind'], string> = {
  pickup: 'Loaded at pickup',
  stop:   'Delivered',
  return: 'Vehicle is back at the yard',
}

/** One row of the booking's road events (GET /admin/assignments/:id/events). */
interface RoadEvent { at: string; kind: string; title: string; detail: string | null; by: string | null }

/**
 * The office finishing the driver's steps when the driver can't (phone stolen,
 * dead), and recording a problem on the road (truck or goods stolen…).
 * Locked by default, like the crew Edit button: Unlock first, so nobody taps a
 * stop done by accident. Each step asks for a reason, which is kept on the stop
 * and in the audit log. The next pickup in order, and any drop-off not yet
 * recorded on a loaded run (any order, so a swap's leftovers can be cleared).
 */
export default function OfficeProgressPanel({ bookingId, status, fleetReturned, paused = false, canAct, allowed, onUpdated }: {
  bookingId:     string
  /** Normalised booking status. */
  status:        string
  fleetReturned: boolean
  /** An open pause: shown as the transit status. */
  paused?:       boolean
  /** Operations Manager / Company Administrator, and nobody else is editing the booking. */
  canAct:        boolean
  /** The Booking Management tier allows it. Read Only sees the buttons disabled. */
  allowed:       boolean
  onUpdated:     () => void
}) {
  const [trips,    setTrips]    = useState<Trip[]>([])
  const [unlocked, setUnlocked] = useState(false)
  const [step,     setStep]     = useState<Step | null>(null)
  const [incident, setIncident] = useState(false)
  const [type,     setType]     = useState<(typeof INCIDENTS)[number]['key']>('truck_stolen')
  const [busy,     setBusy]     = useState(false)
  // The Location / Activity pickers (Figma 2026-11-14): a step, then what was done there.
  const [placeId,  setPlaceId]  = useState('')
  const [activity, setActivity] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [office,   setOffice]   = useState<RoadEvent[]>([])
  const [showEarlier, setShowEarlier] = useState(false)

  // Not on an Assigned booking (user 2026-11-13): the delivery starts only when
  // the driver presses Start Navigation. Before that, a driver without a phone
  // signs in on another one, or the office assigns another driver.
  const live = status === 'in_transit'
  // A Failed booking (nothing delivered) still has a vehicle to bring back,
  // unless it was stolen (then the office records it when settled).
  const needsReturn = (status === 'delivered' || status === 'completed' || status === 'failed') && !fleetReturned

  const [loaded, setLoaded] = useState(false)
  usePanelSection((live || needsReturn) && !loaded)
  const load = useCallback(() => {
    tripService.getTrips(bookingId).then(setTrips).catch(() => setTrips([])).finally(() => setLoaded(true))
    // "Earlier updates": the steps the office already recorded for the driver.
    proxyApi.get<{ data: RoadEvent[] }>(`/admin/assignments/${bookingId}/events`)
      .then(({ data }) => setOffice((data.data ?? []).filter((e) => e.by === 'The office').reverse()))
      .catch(() => {})
  }, [bookingId])
  useEffect(() => { if (live || needsReturn) load() }, [load, live, needsReturn, status])
  // Live: each drop-off the driver confirms moves the next step, so the office
  // never acts on a step that is already done.
  useLiveTable(['live:bookings'], load, { enabled: live || needsReturn })

  if (!canAct || (!live && !needsReturn)) return null

  // The next pickup, the vehicle's return, and any open drop-off on a loaded run.
  const steps: Step[] = []
  if (needsReturn) {
    steps.push({ kind: 'return', id: 'return', label: 'Vehicle is back at the yard', place: 'The yard (vehicle return)' })
  } else {
    const current = [...trips].sort((a, b) => a.trip_number - b.trip_number)
      .find((t) => t.status !== 'completed' && t.status !== 'cancelled')
    if (current?.status === 'pending') {
      steps.push({
        kind: 'pickup', id: current.trip_id,
        label: `Loaded at pickup (trip ${current.trip_number} of ${trips.length})`,
        place: `Pickup · trip ${current.trip_number} of ${trips.length}`,
      })
    }
    // Every drop-off not yet recorded on a loaded run, in any order (user
    // 2026-11-11): after a driver swap the office may need to record stop 4
    // before stop 2. The server only needs the run loaded.
    const multi = trips.length > 1
    for (const t of [...trips].sort((a, b) => a.trip_number - b.trip_number)) {
      if (t.status !== 'in_transit') continue
      for (const s of t.booking_trip_stops ?? []) {
        if (s.status !== 'pending') continue
        const where = s.booking_destinations?.address ?? 'drop-off'
        const n = s.booking_destinations?.sequence_order
        steps.push({
          kind: 'stop', id: s.trip_stop_id,
          label: `Delivered: ${where}${multi ? ` (trip ${t.trip_number})` : ''}`,
          place: `Drop-off${n != null ? ` ${n}` : ''}${multi ? ` · trip ${t.trip_number}` : ''}`,
          address: where,
        })
      }
    }
  }
  const openStops = trips.some((t) => (t.booking_trip_stops ?? []).some((s) => s.status === 'pending'))

  async function confirm(reason: string) {
    if (!step) return
    setBusy(true)
    try {
      await initCsrf()
      const base = `/admin/assignments/${bookingId}/office`
      const url = step.kind === 'pickup' ? `${base}/trips/${step.id}/pickup`
        : step.kind === 'stop' ? `${base}/trip-stops/${step.id}/delivered`
        : `${base}/fleet-return`
      await proxyApi.post(url, { reason })
      appToast.success('Step confirmed for the driver.')
      setStep(null)
      setPlaceId('')
      setActivity('')
      load()
      onUpdated()
    } catch (err) {
      appToast.error(getApiErrorMessage(err, 'Could not confirm this step.'))
    } finally {
      setBusy(false)
    }
  }

  async function report(note: string) {
    setBusy(true)
    try {
      await initCsrf()
      await proxyApi.post(`/admin/assignments/${bookingId}/office/incident`, { incident_type: type, note })
      appToast.success('Problem recorded. The open drop-offs were marked failed and the client was told.')
      setIncident(false)
      load()
      onUpdated()
    } catch (err) {
      appToast.error(getApiErrorMessage(err, 'Could not record the problem.'))
    } finally {
      setBusy(false)
    }
  }

  const locked = !unlocked || busy
  const picked = steps.find((x) => x.id === placeId) ?? null
  const activities = picked ? [ACTIVITY[picked.kind]] : []
  const transitStatus = paused ? 'Paused'
    : status === 'in_transit' ? 'On the road'
    : status === 'failed' ? 'Failed, vehicle not back yet'
    : 'Delivered, vehicle not back yet'
  // Figma "complete for the driver", four states (user 2026-12-01; 1x sizes):
  //  1 locked, no earlier updates: grey card, greyed question, labels and boxes; nothing under the boxes.
  //  2 unlocked, none: orange card and labels, Save transit update, rule, "The delivery failed?" (red outline).
  //  3 unlocked, with earlier updates: as 2 plus "Earlier updates (n)"; the failed box has a grey outline.
  //  4 locked, with earlier updates: as 1 plus a grey "Earlier updates (n)".
  // The box icons differ between the frames too: pin + activity line without
  // earlier updates (1, 2), arrows with them (3, 4). Kept as drawn.
  const hasEarlier = office.length > 0
  const labelColor = unlocked ? PALETTE.orange : MUTED
  const iconColor  = unlocked ? PALETTE.orange : MUTED
  const boxClass = 'w-full h-[35px] rounded-[6px] border border-[#424242] bg-[#141414] pl-2.5 pr-7 text-[12px] font-bold text-white ' +
    'disabled:cursor-not-allowed [color-scheme:dark]'
  const boxIcon = (kind: 'location' | 'activity') => {
    const Icon = hasEarlier ? ChevronDown : kind === 'location' ? MapPin : Activity
    return <Icon aria-hidden size={12} strokeWidth={2} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" style={{ color: iconColor }} />
  }
  const bigButton = 'w-full h-[45px] rounded-[10px] border text-[16px] font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed'

  function save() {
    if (!picked || !activity) {
      appToast.error('Pick the location and the activity first.', { action: 'office-step', entityId: bookingId })
      return
    }
    setStep(picked)
  }

  return (
    <div className={`${CARD_CLASS} px-[15px] pt-2 pb-4 flex flex-col`}
      style={unlocked ? { borderColor: PALETTE.orange } : undefined}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-[5px] min-w-0">
          <AssetIcon name="steering-wheel" />
          <div className="min-w-0">
            <h3 className="text-[14px] font-bold text-white leading-[18px]">Complete for the driver</h3>
            <p className="text-[10px] font-bold leading-tight">
              <span style={{ color: PALETTE.orange }}>Transit status:</span>{' '}
              <span className="text-white">{transitStatus}</span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <LockToggle unlocked={unlocked} allowed={allowed}
            onToggle={() => { setUnlocked((v) => !v); setPlaceId(''); setActivity('') }} />
          <InfoTip text="Use only when the driver can't (phone stolen, lost or dead). No photo or location is recorded; your reason is kept on the stop and in the audit log. A pickup or drop-off done here shows Proof missing until a Proof of Pickup or Proof of Delivery is uploaded for it." />
        </div>
      </div>

      <p className="mt-3 text-[12px] font-bold leading-tight" style={{ color: unlocked ? '#ffffff' : MUTED }}>
        Complete a driver activity time stamp?
      </p>
      {steps.length > 0 ? (
        <div className="mt-2.5 grid grid-cols-1 min-[360px]:grid-cols-2 gap-x-[11px] gap-y-2">
          <label className="flex flex-col gap-1 min-w-0">
            <span className="text-[14px] font-bold leading-tight" style={{ color: labelColor }}>Location</span>
            {/* A pop-up list, not a dropdown: the addresses are too long (user 2026-11-27). */}
            <span className="relative block">
              <button type="button" disabled={locked} {...writeAccess(allowed)}
                onClick={() => setPickerOpen(true)} aria-haspopup="dialog" aria-label="Location"
                className={`${boxClass} flex items-center text-left`}>
                {/* One line, cut with an ellipsis; the full address is in the pop-up list. */}
                {picked ? (
                  <TruncatedText className="flex-1" text={picked.address ? `${picked.place} · ${picked.address}` : picked.place}>
                    {picked.place}
                    {picked.address && <span className="font-normal text-white/70"> · {picked.address}</span>}
                  </TruncatedText>
                ) : <span className="min-w-0 flex-1" />}
              </button>
              {boxIcon('location')}
            </span>
          </label>
          <label className="flex flex-col gap-1 min-w-0">
            <span className="text-[14px] font-bold leading-tight" style={{ color: labelColor }}>Activity</span>
            <span className="relative block">
              <Dropdown value={activity} disabled={locked || !picked} chevron={false} {...writeAccess(allowed)}
                onChange={(e) => setActivity(e.target.value)} aria-label="Activity"
                className={boxClass}>
                <option value="" disabled>{picked ? 'Choose' : ''}</option>
                {activities.map((a) => <option key={a} value={a}>{a}</option>)}
              </Dropdown>
              {boxIcon('activity')}
            </span>
          </label>
        </div>
      ) : (
        <p className="mt-2.5 text-[12px] font-bold" style={{ color: MUTED }}>Nothing to record right now.</p>
      )}

      {unlocked && steps.length > 0 && (
        <button type="button" disabled={busy || !picked || !activity} onClick={save} {...writeAccess(allowed)}
          className={`${bigButton} mt-4`}
          style={{ background: '#4a2f21', borderColor: PALETTE.orange, color: PALETTE.orange }}>
          Save transit update
        </button>
      )}

      {/* Only when the office has recorded something before (user 2026-12-01). */}
      {hasEarlier && (
        <div className="mt-4">
          {/* No outline; the arrow right after the words (Figma, as Earlier pauses). */}
          <ToggleBox open={showEarlier} onOpenChange={setShowEarlier} title={`Earlier updates (${office.length})`}
            className="border-0 rounded-none"
            triggerClassName="flex-none justify-start gap-1.5 px-0 py-1 text-[14px] leading-tight"
            contentClassName="px-0 pb-0 pt-1"
            triggerStyle={{ color: unlocked ? PALETTE.cyan : MUTED }}
            chevronStyle={{ color: unlocked ? PALETTE.cyan : MUTED }}>
              <ul className="flex flex-col">
                {office.map((e, i) => (
                  <li key={`${e.at}-${i}`} className="py-2 border-b border-dashed border-[#818181]/60 last:border-b-0">
                    <p className="text-[10px] font-bold text-white break-words">{e.title}{e.detail ? ` · ${e.detail}` : ''}</p>
                    <p className="text-[10px] font-bold" style={{ color: MUTED }}>{formatDateTime(e.at)} · By: the office</p>
                  </li>
                ))}
              </ul>
          </ToggleBox>
        </div>
      )}

      {/* Locked frames show nothing past the boxes (and the earlier updates). */}
      {unlocked && status === 'in_transit' && openStops && (
        <>
          <div aria-hidden className="mt-4 border-t border-[#424242]" />
          <div className="mt-4 rounded-[10px] border px-[11px] pt-2.5 pb-3 flex flex-col gap-3 bg-[#141414]"
            style={{ borderColor: hasEarlier ? '#424242' : 'rgba(246,38,38,0.6)' }}>
            <div className="flex items-start justify-between gap-2">
              <p className="text-[14px] font-bold leading-tight" style={{ color: PALETTE.red }}>The delivery failed?</p>
              <InfoTip color={hasEarlier ? undefined : PALETTE.red}
                text="Truck or goods stolen, an accident, goods damaged, or the client refused: every drop-off not yet delivered is marked failed and the client and the office are told. This can't be undone." />
            </div>
            <button type="button" disabled={busy} onClick={() => setIncident(true)} {...writeAccess(allowed)}
              className={bigButton}
              style={{ background: '#4f1a1a', borderColor: PALETTE.red, color: PALETTE.red }}>
              Report a problem
            </button>
          </div>
        </>
      )}

      <StopPickerModal
        open={pickerOpen}
        options={steps.map((x) => ({ id: x.id, title: x.place, address: x.address }))}
        value={placeId}
        onPick={(id) => {
          setPlaceId(id)
          const next = steps.find((x) => x.id === id)
          setActivity(next ? ACTIVITY[next.kind] : '')
        }}
        onClose={() => setPickerOpen(false)}
      />

      <RemarksModal
        open={!!step}
        tone="approve"
        title="Confirm for the driver?"
        description={step
          ? `${step.label}. This is recorded as done by the office, not the driver.` +
            (step.kind === 'stop' ? ' No photo is recorded, so the drop-off shows Proof missing until you upload the signed delivery receipt as its Proof of Delivery.'
              : step.kind === 'pickup' ? ' No photo is recorded, so the pickup shows Proof missing until you upload the signed loading slip as its Proof of Pickup.'
              : '')
          : ''}
        remarksLabel="Reason"
        remarksPlaceholder="e.g. Driver's phone was stolen; the client confirmed receipt by phone."
        confirmLabel={busy ? 'Saving…' : 'Confirm'}
        cancelLabel="Cancel"
        busy={busy}
        disableBackdropClose={busy}
        onConfirm={(text) => { void confirm(text) }}
        onCancel={() => { if (!busy) setStep(null) }}
      />

      <RemarksModal
        open={incident}
        tone="danger"
        title="Report a problem on this delivery?"
        description="Every drop-off not yet delivered is marked failed. The client and the office are told. This can't be undone."
        remarksLabel="What happened"
        remarksPlaceholder="e.g. Truck taken at gunpoint on NLEX near Bocaue; police report filed."
        confirmLabel={busy ? 'Saving…' : 'Record problem'}
        cancelLabel="Cancel"
        busy={busy}
        disableBackdropClose={busy}
        onConfirm={(text) => { void report(text) }}
        onCancel={() => { if (!busy) setIncident(false) }}
      >
        <label className="mt-3 block text-xs font-bold text-white/70">
          Problem
          <Dropdown
            value={type}
            onChange={(e) => setType(e.target.value as typeof type)}
            className="mt-1 w-full min-h-[44px] rounded-lg border border-white/15 bg-[#0a0a0a] px-3 text-sm text-white"
            style={{ colorScheme: 'dark' }}
          >
            {INCIDENTS.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}
          </Dropdown>
        </label>
      </RemarksModal>
    </div>
  )
}
