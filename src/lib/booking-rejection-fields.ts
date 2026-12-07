import type { BookingWithRelations } from '@/lib/types/booking-relations'
import { validateSchedule } from '@/lib/validation/bookingValidation'

/**
 * The parts of a booking an approver marks as wrong when rejecting it (user
 * 2026-12-07). The client's resubmission is a NEW booking copied from the
 * rejected one, and only the marked parts can be changed in the form; the
 * server copies every other part from the rejected booking whatever is sent.
 * Mirror of logistics-backend lib/rejection-fields.ts (same ids and labels).
 */
export const REJECTION_FIELDS = [
  'pickup_date',
  'pickup_time',
  'pickup_location',
  'dropoffs',
  'cargo',
  'documents',
] as const

export type RejectionField = (typeof REJECTION_FIELDS)[number]

export const REJECTION_FIELD_LABELS: Record<RejectionField, string> = {
  pickup_date:     'Pickup date',
  pickup_time:     'Pickup time',
  pickup_location: 'Pickup location',
  dropoffs:        'Drop-off locations',
  cargo:           'Cargo',
  documents:       'Documents',
}

/** What each part covers, shown under its tick box in the reject pop-up. */
export const REJECTION_FIELD_HINTS: Record<RejectionField, string> = {
  pickup_date:     'The day of the pickup',
  pickup_time:     'The call time at the pickup',
  pickup_location: 'Where the cargo is picked up',
  dropoffs:        'The drop-off addresses (adding or removing a drop-off also needs Cargo)',
  cargo:           'Products, quantities, weights and sizes',
  documents:       'The attached transaction documents',
}

/** Known ids only, in the order above. */
export function normalizeRejectionFields(fields: readonly string[] | null | undefined): RejectionField[] {
  return REJECTION_FIELDS.filter((f) => fields?.includes(f))
}

/** The parts a rejection marked wrong, or null for a rejection from before 2026-12-07 (all). */
export function rejectionFieldsOf(b: object | null | undefined): RejectionField[] | null {
  const raw = (b as { rejection_fields?: string[] | null } | null | undefined)?.rejection_fields
  return Array.isArray(raw) ? normalizeRejectionFields(raw) : null
}

/** "Pickup date, Cargo and Documents". */
export function rejectionFieldList(fields: readonly string[] | null | undefined): string {
  const names = normalizeRejectionFields(fields).map((f) => REJECTION_FIELD_LABELS[f])
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * Whether the rejected booking's own date and time could still be booked now.
 * When not, date and time open in the resubmission even if they were not
 * marked (the server does the same: editableAfterRejection).
 */
export function scheduleStillBookable(b: BookingWithRelations): boolean {
  const e = validateSchedule(String(b.schedule_date ?? '').slice(0, 10), String(b.call_time ?? '').slice(0, 5))
  return !e.date && !e.time
}

/**
 * The parts the client may change when resubmitting this rejected booking.
 * `scheduleReopened`: date and time are open only because the old ones can no
 * longer be booked.
 */
export function editableAfterRejection(b: BookingWithRelations): { fields: RejectionField[]; scheduleReopened: boolean } {
  const marked = rejectionFieldsOf(b)
  const open = new Set<RejectionField>(marked ?? REJECTION_FIELDS)
  let scheduleReopened = false
  if ((!open.has('pickup_date') || !open.has('pickup_time')) && !scheduleStillBookable(b)) {
    open.add('pickup_date')
    open.add('pickup_time')
    scheduleReopened = true
  }
  return { fields: REJECTION_FIELDS.filter((f) => open.has(f)), scheduleReopened }
}
