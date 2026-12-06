import { CircleSlash } from 'lucide-react'

import { ERROR } from './transaction-theme'
import { Tip } from '@/components/ui/tooltip'

type Stop = { status?: string | null; booking_trips?: { status?: string | null } | null }
type Dest = { status?: string | null; booking_trip_stops?: Stop[] | null }

function destinationsOf(b: Record<string, unknown>): Dest[] {
  const dests = b.booking_destinations
  return Array.isArray(dests) ? dests as Dest[] : []
}

/**
 * What could not be delivered, for the tooltip. Counted per run (trip stop)
 * when the row carries them: each trip carries its own share of the load, so
 * a failed run is goods that did not arrive even when another run delivered to
 * the same drop-off (2026-12-06). Rows without trip stops count drop-offs.
 */
function partlyFailedCount(b: Record<string, unknown>): { failed: number; total: number; perRun: boolean } {
  const dests = destinationsOf(b)
  // A cancelled run never carried anything, so it is not counted.
  const stops = dests
    .flatMap((d) => Array.isArray(d?.booking_trip_stops) ? d.booking_trip_stops : [])
    .filter((s) => s?.booking_trips?.status !== 'cancelled')
  if (stops.length > 0) {
    return {
      failed: stops.filter((s) => s?.status === 'failed').length,
      total:  stops.length,
      // One run per drop-off reads better as "drop-offs".
      perRun: stops.length !== dests.length,
    }
  }
  return { failed: dests.filter((d) => d?.status === 'failed').length, total: dests.length, perRun: false }
}

/** The tooltip line for the tag. */
export function partlyFailedHint(b: Record<string, unknown>): string {
  const n = partlyFailedCount(b)
  if (n.total === 0) return 'Some drop-offs could not be delivered'
  return n.perRun
    ? `${n.failed} of ${n.total} deliveries (one per trip to each drop-off) could not be made`
    : `${n.failed} of ${n.total} drop-offs could not be delivered`
}

/**
 * Delivered or Completed, but a drop-off or one run to it failed (user
 * 2026-11-14, runs since 2026-12-06). A booking where NO drop-off was
 * delivered has the status Failed instead. Matches PARTLY_FAILED_SQL in the
 * backend's booking.model.ts.
 */
export function isPartlyFailed(b: Record<string, unknown>): boolean {
  const status = String(b.status ?? '').toLowerCase()
  if (status !== 'delivered' && status !== 'completed') return false
  return destinationsOf(b).some((d) =>
    d?.status === 'failed' ||
    (Array.isArray(d?.booking_trip_stops) && d.booking_trip_stops.some((s) => s?.status === 'failed')))
}

/**
 * "Partly failed": a substatus line under Delivered / Completed, like
 * "Problem Reported". The pill keeps its own status and colour.
 */
export default function PartlyFailedBadge({ booking, className = 'mt-1' }: {
  booking?:   Record<string, unknown> | null
  className?: string
}) {
  return (
    <Tip label={booking ? partlyFailedHint(booking) : 'Some drop-offs could not be delivered'}><span
      className={`flex w-fit items-center gap-1 whitespace-nowrap text-[10px] font-bold uppercase tracking-wide leading-none ${className}`}
      style={{ color: ERROR }}
    >
      <CircleSlash size={10} aria-hidden />
      Partly Failed
    </span></Tip>
  )
}
