import proxyApi, { initCsrf } from '@/lib/api/auth.api'
import type { DropoffProof, PickupProof } from '@/app/types/documents.types'

interface ApiResponse<T> {
  status: string
  data: T
  message?: string
}

/**
 * How many runs the assigned vehicle makes for a booking, and which drop-offs
 * each run serves.
 *
 * A booking whose cargo is larger than the truck body is NOT crewed with a
 * second vehicle — it is the same truck shuttling: load at the origin, run to a
 * drop-off, come back empty, load again. Operations decides how many runs that
 * takes when it crews the booking, and the driver app works through them in
 * order, taking a fresh proof of pickup photo at each one.
 */

export type TripStatus     = 'pending' | 'in_transit' | 'completed' | 'cancelled'
export type TripStopStatus = 'pending' | 'delivered' | 'failed'

export interface TripStop {
  trip_stop_id:    string
  trip_id:         string
  destination_id:  string
  /** Order of the unload points WITHIN this run — not the bay's order on the booking. */
  sequence_order:  number
  status:          TripStopStatus
  delivered_at:    string | null
  /** Planned arrival (drive time + unloading at earlier stops). */
  proof_photo_url: string | null
  proof_at:        string | null
  /** How much of each cargo line this stop unloads on this run. */
  booking_trip_cargo?: TripCargo[]
  booking_destinations?: {
    destination_id: string
    address:        string
    sequence_order: number
    latitude:       number | null
    longitude:      number | null
    notes:          string | null
    status:         string
  } | null
}

/** One cargo line's share of one run. */
export interface TripCargo {
  trip_cargo_id: string
  item_id:       string
  planned_qty:   number
  /** Null until the run is loaded; what the driver actually put on the truck. */
  loaded_qty:    number | null
}

export interface Trip {
  trip_id:     string
  booking_id:  string
  trip_number: number
  status:      TripStatus
  /** Proof of pickup for THIS run. One photo per run, never one per booking. */
  pickup_proof_photo_url: string | null
  pickup_proof_at:        string | null
  /** The planned estimate, chained run to run — see backend planned-eta.service.ts. */
  notes:       string | null
  booking_trip_stops: TripStop[]
}

/** One run as operations plans it: its drop-offs and how much goes to each. */
export interface TripPlanEntry {
  trip_number?:    number
  destination_ids: string[]
  stops?:          Array<{ destination_id: string; items: Array<{ item_id: string; quantity: number }> }>
  notes?:          string | null
}

const B = '/admin/assignments'

async function get<T>(url: string): Promise<T> {
  const { data } = await proxyApi.get<ApiResponse<T>>(url)
  return data.data
}

export const tripService = {
  /**
   * The booking's runs.
   *
   * The server creates the default plan — one run over every drop-off — on the
   * first read if none was set, so a booking crewed before trips existed opens
   * here showing exactly the single run it has always been rather than a blank
   * planner.
   */
  getTrips: (bookingId: string) => get<Trip[]>(`${B}/${bookingId}/trips`),

  /** Each drop-off's proof state ("Proof missing" / "Proof in review"), for the stop card. */
  getDropoffProof: (bookingId: string) => get<DropoffProof[]>(`${B}/${bookingId}/dropoff-proof`),

  /** Each run's pickup proof state ("Proof missing"), for the stop card (2026-12-01). */
  getPickupProof: (bookingId: string) => get<PickupProof[]>(`${B}/${bookingId}/pickup-proof`),

  /**
   * Replace the runs not loaded yet.
   *
   * A replace rather than a diff: the plan is small and edited as a whole in one
   * panel. Runs already loaded or finished are kept by the server exactly as
   * they are — a driver holding a loaded truck never has their route redefined
   * underneath them — and their quantities count as already delivered.
   */
  setTripPlan: async (bookingId: string, trips: TripPlanEntry[]) => {
    await initCsrf()
    const { data } = await proxyApi.put<ApiResponse<Trip[]>>(`${B}/${bookingId}/trips`, { trips })
    return data.data
  },

  /**
   * When the driver should be at the pickup point (`HH:MM`, PH time), or null
   * to follow the client's call time. Only before the delivery starts. The
   * driver is reminded an hour ahead and may still start earlier.
   */
  setDriverCallTime: async (bookingId: string, driverCallTime: string | null, driverCallDate: string | null = null) => {
    await initCsrf()
    const { data } = await proxyApi.put<ApiResponse<{ driver_call_time: string | null; driver_call_date?: string | null }>>(
      `${B}/${bookingId}/driver-call-time`,
      { driver_call_time: driverCallTime, driver_call_date: driverCallTime ? driverCallDate : null },
    )
    return { time: data.data.driver_call_time, date: data.data.driver_call_date ?? null }
  },

  /** Drive time from the parking to the pick-up if the driver leaves at that call (a warning only). */
  checkDriverCall: async (bookingId: string, date: string, time: string) => {
    const { data } = await proxyApi.get<ApiResponse<DriverCallCheck>>(
      `${B}/${bookingId}/driver-call-check`, { params: { date, time } },
    )
    return data.data
  },
}

export interface DriverCallCheck {
  drive_minutes: number | null
  arrives_at:    string | null
  pickup_at:     string | null
  /** Minutes after the client's pick-up time (≤ 0 = in time). */
  late_minutes:  number | null
  reason?:       'no_parking' | 'no_pickup_point' | 'no_route'
}

/* ── Reading a plan ───────────────────────────────────────────────────────── */

/** A run that has been loaded, or run and returned, can no longer be re-planned. */
export function isStartedTrip(t: Pick<Trip, 'status'>): boolean {
  return t.status === 'in_transit' || t.status === 'completed'
}

/**
 * Whether this booking is really a shuttle.
 *
 * One run over every drop-off is what every booking looked like before trips
 * existed, and it is what the server creates for one that was never planned.
 */
export function isMultiTrip(trips: Trip[]): boolean {
  return trips.filter((t) => t.status !== 'cancelled').length > 1
}
