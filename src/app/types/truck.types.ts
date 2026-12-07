import { TruckModel } from "./truck-model"
import type { BlowbagetsItems, BlowbagetsKey } from "@/lib/services/client/booking.service"
import type { DriverReport } from "./driver-report.types"
import { registrationExpiredBy, type RegistrationStatus } from "@/lib/registration-expiry"

/**
 * One BLOWBAGETS inspection of a vehicle, recorded by the fleet manager. The
 * NEWEST inspection per vehicle decides whether operations may pick it for a
 * booking — a pass holds until a later inspection replaces it.
 */
export interface TruckInspection {
  inspection_id: string
  truck_id:      string
  items:         BlowbagetsItems
  passed:        boolean
  notes:         string | null
  /** One stamped proof photo per vehicle item (sealed links); null before 2026-12-08. */
  photos?:       { item: BlowbagetsKey; url: string }[] | null
  inspected_by:  string | null
  inspected_at:  string
  created_at:    string
  inspector?:    { first_name: string; last_name: string } | null
}

/** The vehicle's regular driver, as Vehicle Management shows them. */
export interface AssignedDriver {
  driver_id:      string
  license_number: string | null
  status:         string | null
  first_name:     string | null
  last_name:      string | null
}

export interface Truck {
  truck_id:     string
  plate_number: string
  model_id?:    string | null
  vehicle_type: string | null
  model_name:   string | null
  truck_model?: TruckModel | null
  status:       'available' | 'recheck_due' | 'in_use' | 'under_maintenance' | 'inactive' | 'archived'
  // Why it is Under Maintenance, when the system put it there: 'breakdown' or
  // 'accident' (a driver report the trip couldn't continue from). Cleared with the hold.
  maintenance_reason?:      'breakdown' | 'accident' | null
  maintenance_since?:       string | null
  maintenance_booking_ref?: string | null
  maintenance_note?:        string | null
  // Most recent inspection, or null when the vehicle has never been inspected
  // (which reads the same as a fail: it can't be assigned).
  latest_inspection?: TruckInspection | null
  // When the vehicle last came home from a booking. A BLOWBAGETS pass clears it
  // for one job and expires on return, so readiness is the two dates compared —
  // see isRoadworthy.
  last_fleet_return_at?: string | null
  // Who normally drives it. This is a default for booking assignment, not a
  // lock — a paired driver on leave must not strand the vehicle.
  assigned_driver_id?: string | null
  assigned_driver?:    AssignedDriver | null
  // Routine service: every N km (entered per vehicle) or every
  // SERVICE_INTERVAL_MONTHS (fixed) since the last service, whichever comes first.
  service_interval_km?:      number | null
  /** Always SERVICE_INTERVAL_MONTHS from a current server; read the constant instead. */
  service_interval_months?:  number | null
  /** `YYYY-MM-DD` */
  last_service_at?:          string | null
  last_service_odometer_km?: number | null
  /** Latest odometer reading (km), typed by the Fleet Manager with a photo. */
  odometer_km?:              number | null
  odometer_recorded_at?:     string | null
  /** Worked out by the server so every screen agrees. */
  service_status?:           ServiceStatus
  /** Back from a delivery and the after-delivery odometer isn't recorded yet. */
  return_odometer_due?:      boolean
  /** `YYYY-MM-DD`, the last day the registration is valid. Null on older vehicles. */
  registration_expiry?:      string | null
  /** Worked out by the server (lib/registration-expiry); expired blocks assignment. */
  registration_status?:      RegistrationStatus
  /** The booking this vehicle is out on: assigned until confirmed back at the yard. Older servers omit it. */
  current_booking?: {
    booking_id:       string
    reference_number: string | null
    status:           string
    schedule_date:    string | null
  } | null
  created_at:   string
  updated_at:   string
}

/**
 * Routine service state (see logistics-backend/src/lib/service-schedule.ts):
 *   missing  — schedule or reading not entered yet (flagged, not blocked)
 *   ok       — nothing due
 *   due_soon — within 10% of the km interval, or 7 days of the date
 *   overdue  — past either limit; cannot be assigned until serviced
 */
export type ServiceState = 'missing' | 'ok' | 'due_soon' | 'overdue'

export interface ServiceStatus {
  state:     ServiceState
  due_km:    number | null
  due_date:  string | null
  km_left:   number | null
  days_left: number | null
}

/**
 * Cleared for the Operations Manager to pick: BLOWBAGETS current, service not
 * overdue, and the registration still valid on `onDay` (the delivery day; today
 * when not given) — the same gates as the server's assertTruckAssignable.
 */
export function isAssignable(
  truck: Pick<Truck, 'latest_inspection' | 'last_fleet_return_at' | 'service_status' | 'return_odometer_due' | 'registration_expiry'> & { status?: Truck['status'] },
  onDay?: string | null,
): boolean {
  // Taken out of service by a person — the server refuses these too.
  if (truck.status === 'under_maintenance' || truck.status === 'inactive' || truck.status === 'archived') return false
  // Back from a job without its return odometer: every job is metered.
  if (truck.return_odometer_due) return false
  // Not road-legal on the delivery day. No date yet (older vehicle) is not blocked.
  if (registrationExpiredBy(truck.registration_expiry, onDay)) return false
  return isRoadworthy(truck) && truck.service_status?.state !== 'overdue'
}

export interface OdometerReading {
  reading_id:       string
  truck_id:         string
  reading_km:       number
  kind:             'initial' | 'pre_trip' | 'post_trip' | 'service' | 'manual'
  photo_url:        string | null
  booking_id:       string | null
  reference_number: string | null
  inspection_id:    string | null
  recorded_at:      string
  recorder:         { first_name: string | null; last_name: string | null } | null
}

export interface TruckService {
  service_id:  string
  truck_id:    string
  serviced_at: string
  odometer_km: number
  work_done:   string
  workshop:    string | null
  receipt_url: string | null
  created_at:  string
  recorder:    { first_name: string | null; last_name: string | null } | null
}

/** "Juan Dela Cruz", or null when the vehicle has no regular driver. */
export function assignedDriverName(truck: Pick<Truck, 'assigned_driver'>): string | null {
  const d = truck.assigned_driver
  if (!d) return null
  const name = `${d.first_name ?? ''} ${d.last_name ?? ''}`.trim()
  return name || null
}

/**
 * True when this vehicle is cleared for operations to assign.
 *
 * Two conditions, mirroring `assertTruckAssignable` on the server: the latest
 * BLOWBAGETS inspection passed, and it was recorded since the vehicle last
 * returned to the yard. A pass clears a truck for the job in front of it — once
 * it comes back it has been loaded, driven and unloaded since anyone looked at
 * it, so the fleet manager inspects it again before it goes out.
 */
export function isRoadworthy(
  truck: Pick<Truck, 'latest_inspection' | 'last_fleet_return_at'>,
): boolean {
  const latest = truck.latest_inspection
  if (latest?.passed !== true) return false

  const lastReturn = truck.last_fleet_return_at
  if (!lastReturn) return true          // never been out; the first pass stands
  return latest.inspected_at > lastReturn
}

/** True when the vehicle is only blocked because it is due a re-check. */
export function needsReinspection(
  truck: Pick<Truck, 'latest_inspection' | 'last_fleet_return_at'>,
): boolean {
  return truck.latest_inspection?.passed === true && !isRoadworthy(truck)
}

/**
 * What a vehicle owes before it can go out — the Maintenance tab, one row per reason
 * (a vehicle can carry several):
 *   return_odometer_due — the after-delivery odometer is still owed
 *   recheck_due         — back from a job since its last pass
 *   never_inspected     — no BLOWBAGETS on record yet
 *   under_maintenance   — someone took it out of service
 *   failed_inspection   — its latest BLOWBAGETS failed
 *   driver_report       — a driver has an unresolved breakdown/accident open on it
 *   service_*           — routine service overdue / due soon / not set up
 *   registration_*      — registration expired / expiring within a month / no date yet
 */
export type MaintenanceReason =
  | 'return_odometer_due'
  | 'recheck_due'
  | 'never_inspected'
  | 'under_maintenance'
  | 'failed_inspection'
  | 'driver_report'
  | 'service_overdue'
  | 'service_due_soon'
  | 'service_schedule_missing'
  | 'registration_expired'
  | 'registration_expiring'
  | 'registration_missing'

export interface MaintenanceTruck extends Truck {
  maintenance_reasons: MaintenanceReason[]
  open_reports:        DriverReport[]
}

/**
 * Months between routine services, the same for every vehicle and not entered
 * (user 2026-11-29). Mirrors SERVICE_INTERVAL_MONTHS in
 * logistics-backend/src/lib/service-schedule.ts.
 */
export const SERVICE_INTERVAL_MONTHS = 1

/** "1 month" / "3 months". */
export function serviceMonthsLabel(): string {
  return `${SERVICE_INTERVAL_MONTHS} ${SERVICE_INTERVAL_MONTHS === 1 ? 'month' : 'months'}`
}

export interface TruckScheduleInput {
  service_interval_km?:      number
  last_service_at?:          string
  last_service_odometer_km?: number
}

export interface CreateTruckInput extends TruckScheduleInput {
  plate_number: string
  model_id?:    string | null
  odometer_km:  number
  odometer_photo_url?: string | null
  /** `YYYY-MM-DD`, last day the registration is valid. Required for a new vehicle. */
  registration_expiry: string
  created_by?:  string | null
  /** The vehicle's regular driver, when paired at creation. */
  assigned_driver_id?: string | null
}

export interface UpdateTruckInput extends TruckScheduleInput {
  /** Only while the vehicle has no reading yet (setting up an older truck). */
  odometer_km?:  number
  /** `YYYY-MM-DD` — the renewed registration's last valid day. */
  registration_expiry?: string
  plate_number?: string
  model_id?:     string | null
  status?:       'available' | 'recheck_due' | 'in_use' | 'under_maintenance' | 'inactive' | 'archived'
  /** `null` unpairs the vehicle; absent leaves the pairing untouched. */
  assigned_driver_id?: string | null
}

export interface CreateTruckModelInput {
  name:               string
  vehicle_type:       string
  length_mm:          number
  width_mm:           number
  height_mm:          number
  suitable_for?:      string | null
  max_volume_cbm?:    number | null
  max_weight_kg?:     number | null
  max_length_cm?:     number | null
  image_url:          string
}

export interface UpdateTruckModelInput {
  name?:               string
  vehicle_type?:       string
  length_mm?:          number
  width_mm?:           number
  height_mm?:          number
  suitable_for?:       string | null
  max_volume_cbm?:     number | null
  max_weight_kg?:      number | null
  max_length_cm?:      number | null
  image_url?:          string | null
}

/** An open breakdown/accident report on a vehicle that just went back in service (fix 3B). */
export interface HeldReport {
  report_id:     string
  incident_type: string | null
  booking_ref:   string | null
  created_at:    string
}
