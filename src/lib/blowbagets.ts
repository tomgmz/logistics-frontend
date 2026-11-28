import type { BlowbagetsItems, BlowbagetsKey } from '@/lib/services/client/booking.service'

/**
 * The fleet manager's BLOWBAGETS vehicle inspection.
 *
 * The inspection belongs to the VEHICLE, not to a booking: the fleet manager
 * records it in Vehicle Management, and only a vehicle whose most recent
 * inspection passed can be selected by operations for a booking. Every item must
 * pass for the inspection as a whole to pass.
 *
 * `key` is the stable identifier — note that Battery and Brakes share the letter
 * B, so the letter alone can't identify an item.
 */
export const BLOWBAGETS_ITEMS: {
  key:    BlowbagetsKey
  letter: string
  label:  string
  hint:   string
  /** Answered by the driver at Start Navigation, never by the inspector (2026-11-28). */
  byDriver?: boolean
}[] = [
  { key: 'battery', letter: 'B', label: 'Battery', hint: 'Terminals clean, charge holding' },
  { key: 'lights',  letter: 'L', label: 'Lights',  hint: 'Head, tail, signal & hazard working' },
  { key: 'oil',     letter: 'O', label: 'Oil',     hint: 'Engine oil at proper level' },
  { key: 'water',   letter: 'W', label: 'Water',   hint: 'Radiator coolant topped up' },
  { key: 'brakes',  letter: 'B', label: 'Brakes',  hint: 'Pedal firm, no leaks' },
  { key: 'air',     letter: 'A', label: 'Air',     hint: 'Tyre pressure within range' },
  { key: 'gas',     letter: 'G', label: 'Gas',     hint: 'Fuel sufficient for the route' },
  { key: 'engine',  letter: 'E', label: 'Engine',  hint: 'Starts clean, no warning lights' },
  { key: 'tires',   letter: 'T', label: 'Tires',   hint: 'Tread & sidewalls sound, spare present' },
  { key: 'self',    letter: 'S', label: 'Self',    hint: 'Driver fit, rested & licensed', byDriver: true },
]

export const BLOWBAGETS_COUNT = BLOWBAGETS_ITEMS.length

/**
 * The nine items the Fleet Manager inspects on the vehicle. The last S, Self, is
 * the driver's own fitness: it can't be answered for whoever drives that day, so
 * the driver answers it at Start Navigation and the vehicle passes on these nine
 * (user 2026-11-28). Older inspections still carry a Self value; it is ignored.
 */
export const VEHICLE_BLOWBAGETS_ITEMS = BLOWBAGETS_ITEMS.filter((it) => !it.byDriver)

/** Turn a partial tick-state into the payload the API expects (the vehicle items only). */
export function toBlowbagetsItems(checked: Record<string, boolean>) {
  return Object.fromEntries(
    VEHICLE_BLOWBAGETS_ITEMS.map((it) => [it.key, !!checked[it.key]]),
  ) as BlowbagetsItems
}
