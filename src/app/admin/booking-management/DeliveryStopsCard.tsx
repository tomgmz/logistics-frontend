'use client'

/**
 * Delivery Stops as Booking Management's design draws it (Figma "delivery
 * stops", 2026-11-14): one card with "Pick up point" (pending / picked up /
 * failed, "Trip 1 of 2", the proof of pickup) and "Drop-off Point(s)" (pending /
 * delivered / failed, each with its proof of delivery).
 *
 * The pickup is per run: a booking split into trips loads at the same pickup
 * once per run, so the card shows the run in progress (or the next one to load).
 *
 * A drop-off recorded without a photo (the office's "Complete for the driver")
 * shows "Proof missing" until a Proof of Delivery is uploaded for it (2026-11-27);
 * a run's pickup loaded without a photo, until a Proof of Pickup is (2026-12-01).
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { FileText } from 'lucide-react'

import { tripService, type Trip } from '@/lib/services/admin/trip.service'
import type { DropoffProof, PickupProof, ProofDocument } from '@/app/types/documents.types'
import { roleLabel } from '@/lib/roles'
import { cachedFetch } from '@/lib/query/useApiQuery'
import { useLiveTable } from '@/lib/hooks/useLiveTable'
import { usePanelSection } from '@/components/ui/PanelReady'
import { writeAccess } from '@/components/layout/ModuleAccess'
import { FileViewButton, ProtectedImg } from '@/components/ui/FileViewer'
import { formatPhDateTime } from '@/lib/office-hours'
import { PALETTE } from '@/lib/palette'
import { CARD_CLASS, MUTED, Tag } from './BookingDetailParts'

const PICKUP_STATUSES = [
  { key: 'pending',   label: 'Pending',   color: PALETTE.yellow },
  { key: 'picked_up', label: 'Picked up', color: PALETTE.green },
  { key: 'failed',    label: 'Failed',    color: PALETTE.red },
] as const
const DROP_STATUSES = [
  { key: 'pending',   label: 'Pending',   color: PALETTE.yellow },
  { key: 'delivered', label: 'Delivered', color: PALETTE.green },
  { key: 'failed',    label: 'Failed',    color: PALETTE.red },
] as const

/** Trips exist once a vehicle is on the booking. */
const HAS_TRIPS = ['assigned', 'in_transit', 'delivered', 'completed', 'failed']

export interface DeliveryStop {
  destination_id:   string
  address:          string
  status:           string
  proof_photo_url?: string | null
  proof_at?:        string | null
  delivered_at?:    string | null
}

function when(at: string | null | undefined): string {
  if (!at) return 'Photo on file'
  try { return formatPhDateTime(at) } catch { return at }
}

/** The dark row with the photo thumbnail: "Proof of pick up", date and time. */
export function ProofRow({ url, at, label }: { url: string; at?: string | null; label: string }) {
  return (
    <FileViewButton
      url={url}
      name={label}
      title={`${label} — open full size`}
      className="w-full flex items-center gap-4 rounded-[8px] bg-[#141414] p-2.5 text-left group"
    >
      <ProtectedImg src={url} alt={label} className="h-[46px] w-[46px] shrink-0 rounded-[4px] object-cover bg-[#d9d9d9]" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold text-white [@media(hover:hover)]:group-hover:text-[#4DF9ED] transition-colors">{label}</span>
        <span className="block text-xs font-bold" style={{ color: MUTED }}>{when(at)}</span>
      </span>
    </FileViewButton>
  )
}

const IMAGE_FILE = /\.(jpe?g|png|webp|gif|heic|heif|avif)$/i

/**
 * A Proof of Delivery / Pickup uploaded by the office for this stop (user
 * 2026-12-02): opens the file, and says who uploaded it and when, the way fleet
 * systems list a stop's proof files on the stop itself.
 */
function ProofDocumentRow({ doc, label }: { doc: ProofDocument; label: string }) {
  const by = doc.uploaded_by_name
    ? `Uploaded by ${doc.uploaded_by_name}${doc.uploaded_by_role ? ` (${roleLabel(doc.uploaded_by_role)})` : ''}`
    : 'Uploaded'
  return (
    <FileViewButton
      url={doc.file_url}
      name={doc.file_name}
      title={`${label}: ${doc.file_name}`}
      className="w-full flex items-center gap-4 rounded-[8px] bg-[#141414] p-2.5 text-left group"
    >
      {IMAGE_FILE.test(doc.file_name) ? (
        <ProtectedImg src={doc.file_url} alt={label} className="h-[46px] w-[46px] shrink-0 rounded-[4px] object-cover bg-[#d9d9d9]" />
      ) : (
        <span className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-[4px] bg-[#2a2828]">
          <FileText size={20} color={MUTED} aria-hidden />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold text-white [@media(hover:hover)]:group-hover:text-[#4DF9ED] transition-colors">{label}</span>
        <span className="block text-xs font-bold break-words" style={{ color: MUTED }}>{by} · {when(doc.uploaded_at)}</span>
      </span>
    </FileViewButton>
  )
}

function PointBox({ address, bright, statuses, current, right, note, children }: {
  address: string
  bright:  boolean
  statuses: ReadonlyArray<{ key: string; label: string; color: string }>
  current: string
  right?:  ReactNode
  note?:   string | null
  children?: ReactNode
}) {
  return (
    <div className="rounded-[10px] border border-[#818181]/70 bg-[#2a2828] px-3 pt-2.5 pb-3 flex flex-col gap-2.5">
      <p className="text-sm font-bold leading-snug break-words" style={{ color: bright ? '#ffffff' : MUTED }}>{address || '—'}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {statuses.map((s) => (
          <Tag key={s.key} color={current === s.key ? s.color : null}>{s.label}</Tag>
        ))}
        {note && <span className="ml-auto text-xs font-bold uppercase" style={{ color: PALETTE.orange }}>{note}</span>}
        {right && <span className={`${note ? '' : 'ml-auto '}text-sm font-bold text-white whitespace-nowrap`}>{right}</span>}
      </div>
      {children}
    </div>
  )
}

const PROOF_WORDS = {
  dropoff: { doc: 'Proof of Delivery', paper: 'signed delivery receipt', of: 'this drop-off' },
  pickup:  { doc: 'Proof of Pickup',   paper: 'signed loading slip',     of: 'this pickup' },
} as const

/** Shown under a delivered drop-off (or a loaded run's pickup) with no photo, by its proof state. */
function MissingProof({ kind = 'dropoff', title, state, onUpload, canUpload }: {
  kind?: keyof typeof PROOF_WORDS
  /** "Trip 2" on a booking with several runs. */
  title?: string | null
  state: DropoffProof['proof_state'] | undefined
  onUpload?: () => void
  canUpload: boolean
}) {
  const w = PROOF_WORDS[kind]
  if (state === 'missing') {
    return (
      <div className="rounded-[8px] border px-3 py-2.5 flex flex-col gap-2" style={{ borderColor: PALETTE.red, background: '#2a0606' }}>
        <div className="flex flex-wrap items-center gap-2">
          <Tag color={PALETTE.red}>Proof missing</Tag>
          {title && <span className="text-xs font-bold text-white/80">{title}</span>}
        </div>
        <p className="text-xs font-bold text-white/80 leading-snug">
          Recorded by the office without a photo. Upload the {w.paper} as a {w.doc} for {w.of};
          the client sees it as soon as it is uploaded.
        </p>
        {onUpload && (
          <button type="button" onClick={onUpload} {...writeAccess(canUpload)}
            // User 2026-12-01: white, the card's full width, the Pause delivery button's 44px height.
            className="w-full h-[44px] rounded-[10px] border px-3 text-[14px] font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            style={{ borderColor: '#FFFFFF', color: '#FFFFFF' }}>
            Upload {w.doc}
          </button>
        )}
      </div>
    )
  }
  // An uploaded proof is shown as its own row (ProofDocumentRow), so nothing
  // here needs to say one exists.
  return <p className="text-xs font-bold text-white/30">No proof photo on file.</p>
}

export default function DeliveryStopsCard({ bookingId, status, origin, stops, pickupProofUrl, pickupProofAt, trips: givenTrips, pickupNote, onUploadProof, onUploadPickupProof, canUploadProof = true }: {
  bookingId: string
  /** Normalised booking status. */
  status:    string
  origin:    string
  stops:     DeliveryStop[]
  /** The booking-level proof (older single-run bookings). */
  pickupProofUrl?: string | null
  pickupProofAt?:  string | null
  /** The runs, when the screen already has them (Transaction History reads them
   *  with its record, and its roles may not hold Booking Management). */
  trips?: Array<Pick<Trip, 'trip_number' | 'status' | 'pickup_proof_photo_url' | 'pickup_proof_at'>> | null
  /** Orange words on the pick-up point's tag row ("Delayed · 1 hr 20 min"). */
  pickupNote?: string | null
  /** Opens the upload for a drop-off's Proof of Delivery; no button without it. */
  onUploadProof?: (destinationId: string) => void
  /** Opens the upload for a run's Proof of Pickup; no button without it. */
  onUploadPickupProof?: (tripId: string) => void
  /** False for Read Only: the button shows disabled. */
  canUploadProof?: boolean
}) {
  const wantTrips = HAS_TRIPS.includes(status) && givenTrips === undefined
  const [fetched, setTrips] = useState<Trip[] | null>(null)
  const trips = givenTrips !== undefined ? givenTrips : fetched
  usePanelSection(wantTrips && fetched === null)

  useEffect(() => {
    if (!wantTrips) return
    let cancelled = false
    cachedFetch(['booking', bookingId, 'trips'], () => tripService.getTrips(bookingId), (t) => setTrips(t ?? []))
      .then((t) => { if (!cancelled) setTrips(t ?? []) })
      .catch(() => { if (!cancelled) setTrips([]) })
    return () => { cancelled = true }
  }, [bookingId, wantTrips, status])
  useLiveTable(['live:bookings'], () => {
    if (!wantTrips) return
    tripService.getTrips(bookingId).then(setTrips).catch(() => {})
  }, { enabled: wantTrips, debounceMs: 1000 })

  // Proof state of drop-offs delivered without a photo. A role that can't read
  // it (403) just sees "No proof photo on file", as before.
  const wantProof = stops.some((s) => s.status === 'delivered' && !s.proof_photo_url)
    || (trips ?? []).some((t) => t.status === 'completed' || t.status === 'in_transit')
  const [proof, setProof] = useState<Map<string, DropoffProof> | null>(null)
  const loadProof = useCallback(() => {
    tripService.getDropoffProof(bookingId)
      .then((rows) => setProof(new Map((rows ?? []).map((r) => [r.destination_id, r]))))
      .catch(() => setProof(new Map()))
  }, [bookingId])
  useEffect(() => { if (wantProof) loadProof() }, [wantProof, loadProof, status])
  useLiveTable(['live:documents', 'live:bookings'], () => { if (wantProof) loadProof() }, { enabled: wantProof, debounceMs: 1000 })
  usePanelSection(wantProof && proof === null)

  // Pickup proof of loaded runs (2026-12-01): "Proof missing" for one loaded
  // without a photo, and any Proof of Pickup uploaded for one. Same 403 fallback.
  const wantPickupProof = (trips ?? []).some((t) => t.status === 'completed' || t.status === 'in_transit')
  const [pickupProof, setPickupProof] = useState<PickupProof[] | null>(null)
  const loadPickupProof = useCallback(() => {
    tripService.getPickupProof(bookingId)
      .then((rows) => setPickupProof(rows ?? []))
      .catch(() => setPickupProof([]))
  }, [bookingId])
  useEffect(() => { if (wantPickupProof) loadPickupProof() }, [wantPickupProof, loadPickupProof, status])
  useLiveTable(['live:documents', 'live:bookings'], () => { if (wantPickupProof) loadPickupProof() }, { enabled: wantPickupProof, debounceMs: 1000 })
  usePanelSection(wantPickupProof && pickupProof === null)
  const pickupsMissing = (pickupProof ?? []).filter((r) => r.proof_state === 'missing')

  const runs = [...(trips ?? [])].filter((t) => t.status !== 'cancelled').sort((a, b) => a.trip_number - b.trip_number)
  // The run in progress, else the next one to load, else the last one.
  const active = runs.find((t) => t.status === 'in_transit')
    ?? runs.find((t) => t.status === 'pending')
    ?? runs[runs.length - 1]
    ?? null
  const loaded = runs.filter((t) => t.status === 'in_transit' || t.status === 'completed')
  const anyLoaded = loaded.length > 0 || !!pickupProofUrl

  const pickupStatus =
    active && active.status === 'pending'
      ? (status === 'failed' && !anyLoaded ? 'failed' : 'pending')
      : active
        ? 'picked_up'
        : status === 'failed' && !anyLoaded ? 'failed'
        : anyLoaded ? 'picked_up' : 'pending'

  // Newest loading photo: the run in progress or the last one loaded.
  const proofRun = [...loaded].reverse().find((t) => t.pickup_proof_photo_url) ?? null
  const proofUrl = proofRun?.pickup_proof_photo_url ?? pickupProofUrl ?? null
  const proofAt  = proofRun?.pickup_proof_at ?? pickupProofAt ?? null
  const multi = runs.length > 1

  return (
    <div className={`${CARD_CLASS} px-3.5 sm:px-4 pt-3 pb-4 flex flex-col gap-3`}>
      <h4 className="text-sm font-bold" style={{ color: PALETTE.cyan }}>Pick up point</h4>
      <PointBox
        address={origin}
        bright
        statuses={PICKUP_STATUSES}
        current={pickupStatus}
        right={multi && active ? `Trip ${active.trip_number} of ${runs.length}` : null}
        note={pickupNote}
      >
        {proofUrl && (
          <ProofRow url={proofUrl} at={proofAt}
            label={multi && proofRun ? `Proof of pick up (trip ${proofRun.trip_number})` : 'Proof of pick up'} />
        )}
        {(pickupProof ?? []).flatMap((r) => (r.documents ?? []).map((doc) => (
          <ProofDocumentRow key={doc.document_id} doc={doc}
            label={multi ? `Proof of Pickup (trip ${r.trip_number})` : 'Proof of Pickup'} />
        )))}
        {pickupsMissing.map((r) => (
          <MissingProof
            key={r.trip_id}
            kind="pickup"
            title={multi ? `Trip ${r.trip_number}` : null}
            state="missing"
            canUpload={canUploadProof}
            onUpload={onUploadPickupProof ? () => onUploadPickupProof(r.trip_id) : undefined}
          />
        ))}
      </PointBox>

      <h4 className="text-sm font-bold mt-1" style={{ color: PALETTE.cyan }}>Drop-off Point(s)</h4>
      {stops.length === 0 ? (
        <p className="text-sm text-white/40">No stops on this booking.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {stops.map((s) => {
            const row = proof?.get(s.destination_id)
            const docs = row?.documents ?? []
            // A later visit can lack a photo even when the bay shows one.
            const missing = row?.proof_state === 'missing'
            const noProofAtAll = !s.proof_photo_url && s.status === 'delivered' && docs.length === 0
            return (
              <li key={s.destination_id}>
                <PointBox
                  address={s.address}
                  bright={s.status === 'delivered'}
                  statuses={DROP_STATUSES}
                  current={s.status}
                >
                  {s.proof_photo_url && (
                    <ProofRow url={s.proof_photo_url} at={s.proof_at ?? s.delivered_at} label="Proof of delivery" />
                  )}
                  {docs.map((doc) => <ProofDocumentRow key={doc.document_id} doc={doc} label="Proof of Delivery" />)}
                  {(missing || noProofAtAll) && (
                    <MissingProof
                      state={row?.proof_state}
                      canUpload={canUploadProof}
                      onUpload={onUploadProof ? () => onUploadProof(s.destination_id) : undefined}
                    />
                  )}
                </PointBox>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
