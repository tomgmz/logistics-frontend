export type BookingStatus =
  | 'BOOKED'
  | 'PENDING'
  | 'APPROVED'
  | 'ASSIGNED'
  | 'IN_TRANSIT'
  | 'ARRIVED'
  // Driver finished every drop-off; waiting on the client's confirmation.
  | 'DELIVERED'
  | 'COMPLETED'
  // No drop-off was delivered (stolen truck, accident…). Final, like Cancelled.
  | 'FAILED'
  | 'CANCELLED'

export function asBookingStatus(raw: string): BookingStatus | 'UNKNOWN' {
  const normalized = raw.replace(/\s+/g, '_').toUpperCase()
  const known: BookingStatus[] = [
    'BOOKED', 'PENDING', 'APPROVED', 'ASSIGNED',
    'IN_TRANSIT', 'ARRIVED', 'DELIVERED', 'COMPLETED', 'FAILED', 'CANCELLED',
  ]
  return (known as string[]).includes(normalized)
    ? (normalized as BookingStatus)
    : 'UNKNOWN'
}

export interface BookingDetail {
  booking_id:       string
  reference_number?: string | null
  client_id:        string

  origin:             string
  origin_latitude?:   number | null
  origin_longitude?:  number | null

  // Null until operations assigns a vehicle.
  truck_type_needed:  string | null

  schedule_date:  string
  call_time:      string
  /** BLOWBAGETS Self, answered by the driver at Start Navigation (2026-11-28). */
  driver_self_check_at?:   string | null
  driver_self_check_name?: string | null
  /** The driver said they were not fit to drive; the start was refused. */
  driver_unfit_at?:        string | null
  driver_unfit_name?:      string | null
  // When operations wants the driver at the pickup point; null = call_time.
  driver_call_time?: string | null
  // Its day (booking day or the day before); null = the booking day.
  driver_call_date?: string | null
  status:         string

  // Set while the driver has the delivery paused. The reason category is the
  // only part the client is told; the driver's note is staff-only and is not
  // on this record.
  paused_at?:     string | null
  pause_reason?:  string | null
  // Every pause's continuation (the open one has no resumed_at): the day + call
  // time the office expects the delivery to move again. See lib/pause-continuation.
  // Set by delay.scheduler while the next stop runs 15+ min past its planned
  // window. delay_expected_at is null when the truck has no recent position.
  delayed_since?:        string | null
  delay_minutes?:        number | null
  delay_expected_at?:    string | null
  delay_destination_id?: string | null
  pauses?:        Array<{ expected_resume_date: string | null; expected_resume_call_time: string | null; resumed_at: string | null }> | null

  required_volume_cbm?:  number | null
  required_weight_kg?:   number | null
  required_length_cm?:   number | null
  stackable_required?:   boolean | null
  non_stackable_cargo?:  boolean | null

  created_at?:         string
  updated_at?:         string

  /** When the truck first reached the pickup point (delay.scheduler). */
  pickup_arrived_at?:  string | null

  transaction_documents?:  string[] | null

  // Proof of pickup: photo the driver took at the origin when confirming it.
  pickup_proof_photo_url?: string | null
  pickup_proof_at?:        string | null

  driver?: {
    driver_id?: string
    name?:      string
    truck?: {
      plate_number?: string
      vehicle_type?:   string
    }
  } | null

  booking_destinations?: {
    destination_id:  string
    address:         string
    sequence_order:  number
    status:          'pending' | 'delivered' | 'failed'
    delivered_at?:   string | null
    // Proof of delivery: photo the driver took at this drop-off.
    proof_photo_url?: string | null
    proof_at?:        string | null
    latitude?:       number | null
    longitude?:      number | null
  }[]

  vehicle?: {
    plate_number: string
    vehicle_type:   string
  } | null

  clients?: {
    client_id:      string
    company_name?:  string | null
  } | null

    booking_cargo_items?: {
    item_id:         string
    // Which drop-off this line is bound for. Null on bookings taken before
    // cargo was recorded per destination — the trip planner shows those under
    // no particular bay rather than guessing one.
    destination_id?: string | null
    commodity_id?:   string | null
    commodity_text?: string | null
    product_id?:     string | null
    product_text?:   string | null
    shc_id?:         string | null
    shc_text?:       string | null
    ashc_id?:        string | null
    ashc_text?:      string | null
    quantity?:       number | null
    weight_kg?:      number | null
    volume_cbm?:     number | null
    length_cm?:      number | null
    width_cm?:       number | null
    height_cm?:      number | null
    /** Unit the client typed the size in; sizes are cm. null = cm. */
    dimension_unit?: string | null
    notes?:          string | null
    commodities?:    { name: string; category?: string | null } | null
    products?:       { name: string; unit?: string | null } | null
    shc?:            { code: string; name: string; type: string } | null
    ashc?:           { code: string; name: string; type: string } | null
  }[]
}

export interface OptimizedStop {
  destination_id:           string
  address:                  string
  latitude:                 number
  longitude:                number
  optimized_sequence_order: number
  status:                   'pending' | 'delivered' | 'failed'
  notes?:                   string | null
  /** Loads bound for this drop-off across the trips, and how many have unloaded. */
  loads_total?:             number
  loads_done?:              number
  estimated_arrival?:       string
  total_duration?:          number
}

export interface OptimizeRouteResponse {
  booking_id:   string
  total_stops:  number
  /** The drop-off the driver is heading to on the loaded run (their chosen order). Null when not on the road. */
  heading_to_destination_id?: string | null

  origin: {
    address:   string
    latitude:  number
    longitude: number
  }

  optimized_stops: OptimizedStop[]

  total_duration?: number
  total_distance?: number
}