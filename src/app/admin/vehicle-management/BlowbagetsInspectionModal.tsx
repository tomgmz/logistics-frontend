'use client'

import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Camera, Check, ClipboardCheck, Loader2, Lock, X } from 'lucide-react'

import { BLOWBAGETS_ITEMS, VEHICLE_BLOWBAGETS_ITEMS, toBlowbagetsItems } from '@/lib/blowbagets'
import {
  adminFetchTruckInspections,
  adminRecordTruckInspection,
  adminUploadInspectionPhoto,
} from '@/lib/services/admin/trucks.service'
import type { BlowbagetsKey } from '@/lib/services/client/booking.service'
import { FileViewButton, ProtectedImg } from '@/components/ui/FileViewer'
import { FieldError, errorBorder } from '@/components/ui/FieldError'
import type { Truck, TruckInspection } from '@/app/types/truck.types'
import { appToast } from '@/lib/toast'
import { getApiErrorMessage } from '@/lib/api-error'
import { useRecordLock } from '@/lib/hooks/useRecordLock'
import RecordLockBanner from '@/components/ui/RecordLockBanner'
import ReusableModal from '@/components/layout/ReusableModal'
import { useFormGuard } from '@/lib/hooks/useFormGuard'
import { useResolveHeldReports } from './ResolveHeldReports'

/**
 * The fleet manager's BLOWBAGETS inspection of one vehicle.
 *
 * This is the gate on the whole assignment flow: operations can only pick a
 * vehicle whose MOST RECENT inspection passed, and a pass holds until a later
 * inspection replaces it. Every item must be ticked to pass — leaving any item
 * unticked records a failure and takes the vehicle out of the selectable pool
 * until it passes a re-check.
 *
 * Self, the last S, is locked: it is the driver's own fitness, so the driver
 * answers it at Start Navigation and the vehicle passes on the other nine
 * (user 2026-11-28).
 *
 * Every vehicle item needs its own proof photo, pass or fail (user 2026-12-07).
 * Each photo uploads as soon as it is taken and the server burns the time,
 * plate, item and inspector into it; the server also refuses a photo taken for
 * another vehicle or the same picture used for two items.
 *
 * The odometer is not taken here. It has its own Update Odometer action, so a
 * re-check (for example before a paused multi-trip run resumes) needs no reading.
 */

function fmtWhen(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

/** Matches the API's upload limit (uploadSingle, 5 MB). */
const MAX_PHOTO_BYTES = 5 * 1024 * 1024
const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp']

interface ItemPhoto {
  url:        string | null
  uploading?: boolean
  error?:     string | null
}

function inspectorName(row: TruckInspection): string | null {
  if (!row.inspector) return null
  return `${row.inspector.first_name} ${row.inspector.last_name}`.trim() || null
}

export default function BlowbagetsInspectionModal({
  truck,
  onClose,
  onRecorded,
}: {
  truck:      Truck | null
  onClose:    () => void
  onRecorded: (inspection: TruckInspection) => void
}) {
  const [checked, setChecked] = useState<Record<string, boolean>>({})
  const [notes,   setNotes]   = useState('')
  const [busy,    setBusy]    = useState(false)
  // Recording decides whether operations can assign the vehicle, so it is
  // confirmed like every other decision on this screen.
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [photos,  setPhotos]  = useState<Partial<Record<BlowbagetsKey, ItemPhoto>>>({})
  // The "Add a photo" checks show only after Record was pressed once.
  const [showPhotoErrors, setShowPhotoErrors] = useState(false)
  const fileRef   = useRef<HTMLInputElement>(null)
  const pickFor   = useRef<BlowbagetsKey | null>(null)
  const [history, setHistory] = useState<TruckInspection[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)

  // Recording an inspection changes whether the vehicle can be assigned; two
  // inspectors on one truck at once would each record over the other.
  const lock = useRecordLock({ type: 'truck', id: truck?.truck_id ?? null })

  const doneCount = VEHICLE_BLOWBAGETS_ITEMS.filter((it) => checked[it.key]).length
  const total     = VEHICLE_BLOWBAGETS_ITEMS.length
  const willPass  = doneCount === total
  const photoCount = VEHICLE_BLOWBAGETS_ITEMS.filter((it) => photos[it.key]?.url).length
  const uploading  = VEHICLE_BLOWBAGETS_ITEMS.some((it) => photos[it.key]?.uploading)

  // Each time a different vehicle is opened, start from a blank checklist — a
  // carried-over tick would be a fault recorded as passed.
  useEffect(() => {
    setChecked({})
    setNotes('')
    setPhotos({})
    setShowPhotoErrors(false)
    setConfirmOpen(false)
    if (!truck) return

    let cancelled = false
    setHistoryLoading(true)
    adminFetchTruckInspections(truck.truck_id)
      .then((rows) => { if (!cancelled) setHistory(rows) })
      .catch(() => { if (!cancelled) setHistory([]) })
      .finally(() => { if (!cancelled) setHistoryLoading(false) })

    return () => { cancelled = true }
  }, [truck?.truck_id])

  const heldReports = useResolveHeldReports()

  const submit = async () => {
    if (!truck) return
    setBusy(true)
    try {
      const inspection = await adminRecordTruckInspection(truck.truck_id, {
        items:  toBlowbagetsItems(checked),
        notes:  notes.trim() || null,
        photos: VEHICLE_BLOWBAGETS_ITEMS.map((it) => ({ item: it.key, url: photos[it.key]?.url ?? '' })),
      })
      setHistory((prev) => [inspection, ...prev])
      setConfirmOpen(false)
      onRecorded(inspection)
      // Back in service with breakdown/accident reports still open: offer to close them (3B).
      heldReports.offer(truck.plate_number, inspection.reports_to_resolve)
      appToast.success(
        inspection.passed
          ? `${truck.plate_number} passed — the Operations Manager can now assign it.`
          : `${truck.plate_number} failed — it can't be assigned until it passes a re-check.`,
        { action: 'truck-inspection', entityId: truck.truck_id },
      )
      onClose()
    } catch (e) {
      setConfirmOpen(false)
      appToast.error(getApiErrorMessage(e, 'Request failed. Please try again.'), {
        action: 'truck-inspection', entityId: truck.truck_id,
      })
    } finally {
      setBusy(false)
    }
  }

  function review() {
    // Every item needs its photo before anything is recorded; the check shows
    // under each item that is missing one.
    if (uploading || photoCount < total) { setShowPhotoErrors(true); return }
    setConfirmOpen(true)
  }

  function takePhoto(key: BlowbagetsKey) {
    pickFor.current = key
    fileRef.current?.click()
  }

  async function onPhotoPicked(file: File | undefined) {
    const key = pickFor.current
    pickFor.current = null
    if (!file || !key || !truck) return
    if (!PHOTO_TYPES.includes(file.type)) {
      setPhotos((prev) => ({ ...prev, [key]: { url: prev[key]?.url ?? null, error: 'PNG, JPG or WEBP only.' } }))
      return
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setPhotos((prev) => ({ ...prev, [key]: { url: prev[key]?.url ?? null, error: 'Photo must be 5 MB or smaller.' } }))
      return
    }
    const truckId = truck.truck_id
    setPhotos((prev) => ({ ...prev, [key]: { url: prev[key]?.url ?? null, uploading: true } }))
    try {
      const url = await adminUploadInspectionPhoto(truckId, key, file)
      setPhotos((prev) => ({ ...prev, [key]: { url } }))
    } catch (e) {
      setPhotos((prev) => ({
        ...prev,
        [key]: { url: prev[key]?.url ?? null, error: getApiErrorMessage(e, 'The photo did not upload. Try again.') },
      }))
    }
  }

  // Closing with ticks, notes or photos asks first (user 2026-11-27).
  const guard = useFormGuard(doneCount > 0 || !!notes.trim() || Object.keys(photos).length > 0)
  const requestClose = () => { if (!busy) guard.requestClose(onClose) }

  return (
    <>
    {guard.modal}
    {heldReports.modal}
    <ReusableModal
      open={!!truck && confirmOpen}
      title={willPass ? 'Approve vehicle?' : 'Record failed inspection?'}
      description={truck
        ? willPass
          ? `All ${total} vehicle items passed, each with its photo. ${truck.plate_number} will be cleared for the Operations Manager to assign. The driver confirms Self when starting navigation.`
          : `${total - doneCount} of ${total} items were left unticked. ${truck.plate_number} will be recorded as failed, taken out of service, and blocked from assignment until it passes a re-check.`
        : undefined}
      confirmLabel={busy ? 'Recording…' : willPass ? 'Approve' : 'Record fail'}
      cancelLabel="Cancel"
      disableBackdropClose={busy}
      onCancel={() => { if (!busy) setConfirmOpen(false) }}
      onConfirm={() => { if (!busy) void submit() }}
    />
    <AnimatePresence>
      {truck && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-black/70"
            onClick={requestClose}
          />
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ type: 'spring', damping: 26, stiffness: 280 }}
            role="dialog"
            aria-modal="true"
            aria-label={`BLOWBAGETS inspection for ${truck.plate_number}`}
            className="fixed z-[61] inset-x-0 bottom-0 sm:inset-0 sm:m-auto sm:h-fit sm:max-h-[88dvh] w-full sm:max-w-lg
                       rounded-t-2xl sm:rounded-2xl border border-white/[0.10] bg-[var(--color-surface)]
                       flex flex-col shadow-2xl overflow-hidden"
          >
            <div className="shrink-0 flex items-start justify-between gap-3 px-4 py-3 border-b border-white/[0.07]">
              <div className="flex items-center gap-2.5 min-w-0">
                <ClipboardCheck size={18} className="text-[var(--color-cyan)] shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-white truncate">BLOWBAGETS inspection</h2>
                  <p className="text-[11px] text-white/45 truncate font-mono">
                    {truck.plate_number}
                    {truck.truck_model?.name ? ` · ${truck.truck_model.name}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={requestClose}
                className="p-1.5 rounded-lg hover:bg-white/5 text-white/60 shrink-0"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              <RecordLockBanner lock={lock} noun="vehicle" />
              <div className="flex items-center justify-between">
                <p className="text-[11px] text-white/45 leading-snug pr-3">
                  Tick every item you physically inspected and found sound, and take a photo of each one,
                  pass or fail. Anything left unticked records a fault and blocks the vehicle from being
                  assigned. Self is the driver&apos;s, confirmed in the app when they start navigation.
                </p>
                <span
                  className="shrink-0 text-[11px] font-bold tabular-nums px-2 py-0.5 rounded-md border"
                  style={
                    willPass
                      ? { color: 'var(--color-cyan)', borderColor: 'rgba(77,249,237,0.40)', background: 'rgba(77,249,237,0.12)' }
                      : { color: 'rgba(255,255,255,0.5)', borderColor: 'rgba(255,255,255,0.15)' }
                  }
                >
                  {doneCount}/{total}
                </span>
              </div>

              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                capture="environment"
                className="hidden"
                onChange={(e) => { void onPhotoPicked(e.target.files?.[0]); e.target.value = '' }}
              />

              <ul className="space-y-1.5">
                {BLOWBAGETS_ITEMS.map((it) => {
                  const on = !!checked[it.key]
                  if (it.byDriver) return (
                    <li key={it.key}>
                      <div
                        aria-disabled="true"
                        className="w-full flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left opacity-60 cursor-not-allowed"
                        style={{ borderColor: 'rgba(255,255,255,0.08)', background: 'rgba(0,0,0,0.20)' }}
                      >
                        <span className="shrink-0 w-5 h-5 rounded-md border border-white/20 flex items-center justify-center text-white/50">
                          <Lock size={11} strokeWidth={2.5} />
                        </span>
                        <span className="shrink-0 w-4 text-center text-[12px] font-black text-white/40">{it.letter}</span>
                        <span className="flex flex-col min-w-0">
                          <span className="text-sm font-semibold text-white/75">{it.label}</span>
                          <span className="text-[10px] text-white/45">Confirmed by the driver in the app when they start navigation</span>
                        </span>
                      </div>
                    </li>
                  )
                  const photo      = photos[it.key]
                  const photoError = photo?.error ?? (showPhotoErrors && !photo?.url && !photo?.uploading ? 'Add a photo of this item.' : null)
                  return (
                    <li key={it.key}>
                      <div className="flex items-stretch gap-1.5">
                      <button
                        type="button"
                        disabled={busy || lock.readOnly}
                        onClick={() => setChecked((prev) => ({ ...prev, [it.key]: !prev[it.key] }))}
                        aria-pressed={on}
                        className="flex-1 min-w-0 flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left
                                   transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        style={
                          on
                            ? { borderColor: 'rgba(77,249,237,0.35)', background: 'rgba(77,249,237,0.08)' }
                            : { borderColor: 'rgba(255,255,255,0.08)', background: 'rgba(0,0,0,0.20)' }
                        }
                      >
                        <span
                          className="shrink-0 w-5 h-5 rounded-md border flex items-center justify-center"
                          style={
                            on
                              ? { borderColor: 'var(--color-cyan)', background: 'var(--color-cyan)', color: '#04201e' }
                              : { borderColor: 'rgba(255,255,255,0.25)' }
                          }
                        >
                          {on && <Check size={13} strokeWidth={3} />}
                        </span>
                        <span
                          className="shrink-0 w-4 text-center text-[12px] font-black"
                          style={{ color: on ? 'var(--color-cyan)' : 'rgba(255,255,255,0.4)' }}
                        >
                          {it.letter}
                        </span>
                        <span className="flex flex-col min-w-0">
                          <span className={`text-sm font-semibold ${on ? 'text-white' : 'text-white/75'}`}>
                            {it.label}
                          </span>
                          <span className="text-[10px] text-white/35 truncate">{it.hint}</span>
                        </span>
                      </button>
                      {/* The item's proof photo: tap to take it, tap the picture to retake. */}
                      <button
                        type="button"
                        disabled={busy || lock.readOnly || !!photo?.uploading}
                        onClick={() => takePhoto(it.key)}
                        aria-label={photo?.url ? `Retake the ${it.label} photo` : `Take a photo of ${it.label}`}
                        className={`shrink-0 w-12 rounded-lg border border-dashed border-white/20 overflow-hidden
                                    flex flex-col items-center justify-center gap-0.5 text-white/60
                                    disabled:opacity-40 disabled:cursor-not-allowed ${errorBorder(photoError)}`}
                      >
                        {photo?.uploading ? (
                          <Loader2 size={16} className="animate-spin" />
                        ) : photo?.url ? (
                          <ProtectedImg src={photo.url} alt={`${it.label} photo`} className="w-full h-full object-cover" />
                        ) : (
                          <>
                            <Camera size={15} />
                            <span className="text-[9px] font-semibold">Photo</span>
                          </>
                        )}
                      </button>
                      </div>
                      <FieldError>{photoError}</FieldError>
                    </li>
                  )
                })}
              </ul>

              <div>
                <label htmlFor="inspection-notes" className="text-[11px] text-white/40 block mb-1">
                  Notes {!willPass && <span className="text-[#f62626]">— describe the fault</span>}
                </label>
                <textarea
                  id="inspection-notes"
                  value={notes}
                  disabled={busy || lock.readOnly}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                  maxLength={500}
                  placeholder={willPass ? 'Optional' : 'e.g. Nearside rear tyre worn below the limit'}
                  className="w-full rounded-lg border border-white/10 bg-[#1a1a1a] text-sm text-white px-3 py-2
                             outline-none focus:border-[var(--color-cyan)]/50 disabled:opacity-50 resize-none"
                />
              </div>

              {/* Past inspections, so the fleet manager can see what changed. */}
              <div>
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-white/40 mb-2">
                  Inspection history
                </h3>
                {historyLoading ? (
                  <p className="text-[11px] text-white/35">Loading…</p>
                ) : history.length === 0 ? (
                  <p className="text-[11px] text-white/35">
                    Never inspected. This vehicle cannot be assigned until it passes.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {history.slice(0, 5).map((row) => {
                      const who    = inspectorName(row)
                      const failed = VEHICLE_BLOWBAGETS_ITEMS.filter((it) => !row.items[it.key])
                      return (
                        <li
                          key={row.inspection_id}
                          className="rounded-lg border border-white/[0.07] bg-black/20 px-2.5 py-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded border"
                              style={
                                row.passed
                                  ? { color: 'var(--color-cyan)', borderColor: 'rgba(77,249,237,0.35)', background: 'rgba(77,249,237,0.10)' }
                                  : { color: '#f62626', borderColor: 'rgba(246,38,38,0.35)', background: 'rgba(246,38,38,0.10)' }
                              }
                            >
                              {row.passed ? 'Passed' : 'Failed'}
                            </span>
                            <span className="text-[10px] text-white/35">{fmtWhen(row.inspected_at)}</span>
                          </div>
                          {failed.length > 0 && (
                            <p className="text-[11px] text-[#f62626]/90 mt-1 leading-snug">
                              {failed.map((f) => f.label).join(', ')}
                            </p>
                          )}
                          {row.notes && <p className="text-[11px] text-white/55 mt-1 leading-snug">{row.notes}</p>}
                          {!!row.photos?.length && (
                            <div className="flex flex-wrap gap-1 mt-1.5">
                              {row.photos.map((ph) => {
                                const label = VEHICLE_BLOWBAGETS_ITEMS.find((it) => it.key === ph.item)?.label ?? ph.item
                                return (
                                  <FileViewButton
                                    key={ph.item}
                                    url={ph.url}
                                    name={`${truck.plate_number} ${label}`}
                                    ariaLabel={`View the ${label} photo`}
                                    className="block w-9 h-9 rounded-md overflow-hidden border border-white/10"
                                  >
                                    <ProtectedImg src={ph.url} alt={label} className="w-full h-full object-cover" />
                                  </FileViewButton>
                                )
                              })}
                            </div>
                          )}
                          {who && <p className="text-[10px] text-white/30 mt-1">by {who}</p>}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </div>

            <div className="shrink-0 flex gap-2 px-4 py-3 border-t border-white/[0.07]">
              <button
                type="button"
                disabled={busy}
                onClick={requestClose}
                className="flex-1 py-2 rounded-lg text-sm font-bold border border-white/10
                           text-white/50 hover:text-white transition-colors disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || lock.readOnly || uploading}
                onClick={review}
                className="flex-1 py-2 rounded-lg text-sm font-bold transition-colors disabled:opacity-40"
                style={
                  willPass
                    ? { background: 'rgba(77,249,237,0.12)', border: '1px solid rgba(77,249,237,0.30)', color: 'var(--color-cyan)' }
                    : { background: 'rgba(246,38,38,0.10)', border: '1px solid rgba(246,38,38,0.30)', color: '#f62626' }
                }
              >
                {busy ? 'Recording…' : uploading ? 'Uploading photo…' : willPass ? 'Record pass' : `Record fail (${total - doneCount})`}
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
    </>
  )
}
