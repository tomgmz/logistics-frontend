/**
 * The vehicle on a booking now: a vendor's typed plate off the delivery, or the
 * assigned fleet truck's. Same rule as the backend's fleet map
 * (getFleetPositionsService). Lists and details re-read on live:bookings, which
 * deliveries and truck_assignments both signal, so a crew change shows live.
 */
export function bookingPlate(booking: unknown): string | null {
  const b = (booking ?? {}) as {
    deliveries?: { is_vendor_supplied?: boolean | null; vendor_vehicle_plate?: string | null }[] | null
    truck_assignments?: { trucks?: { plate_number?: string | null } | null }[] | null
  }
  const delivery = b.deliveries?.[0]
  const plate = delivery?.is_vendor_supplied
    ? delivery.vendor_vehicle_plate
    : b.truck_assignments?.[0]?.trucks?.plate_number
  return plate?.trim() || null
}
