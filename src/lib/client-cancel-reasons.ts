/**
 * Why a client cancelled their own booking before approval: an optional pick
 * from a short list, like Lalamove and Grab (user 2026-12-07). Mirror of the
 * backend's lib/client-cancel-reasons.ts (same codes, DB CHECK).
 */
export const CLIENT_CANCEL_REASONS = [
  { value: 'plans_changed',     label: 'Plans changed' },
  { value: 'booked_by_mistake', label: 'Booked by mistake' },
  { value: 'wrong_details',     label: 'Wrong details' },
  { value: 'found_another_way', label: 'Found another way to deliver' },
  { value: 'other',             label: 'Other' },
] as const

export type ClientCancelReason = (typeof CLIENT_CANCEL_REASONS)[number]['value']

/** Most a cancel note may hold (server and DB limit). */
export const CLIENT_CANCEL_NOTE_MAX = 500

/** "Plans changed: <note>", "<note>", "Plans changed", or null. */
export function clientCancelReasonText(reason: string | null | undefined, note: string | null | undefined): string | null {
  const label = reason && reason !== 'other'
    ? CLIENT_CANCEL_REASONS.find((r) => r.value === reason)?.label ?? null
    : null
  const n = note?.trim() || null
  if (label && n) return `${label}: ${n}`
  return label ?? n
}

/** Whether the client cancelled this booking themselves (status cancelled, labelled "Cancelled"). */
export function isClientCancelled(b: object): boolean {
  const x = b as { status?: unknown; client_cancelled_at?: unknown }
  return String(x.status ?? '').toLowerCase() === 'cancelled' && !!x.client_cancelled_at
}
