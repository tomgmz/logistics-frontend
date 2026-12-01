import type { Metadata } from 'next'
import TransitTrackingView from '@/app/admin/transit-tracking/TransitTrackingView'

export const metadata: Metadata = {
  title: 'Transit Tracking',
}

/** `?booking=202611-00193` opens that booking's route (Booking Management's link). */
export default async function OpsManagerTransitTracking({
  searchParams,
}: {
  searchParams: Promise<{ booking?: string | string[] }>
}) {
  const { booking } = await searchParams
  const bookingKey = typeof booking === 'string' && booking.trim() ? booking.trim() : undefined
  return (
    <div className="flex flex-1 min-h-0 flex-col bg-[var(--color-bg)]">
      <TransitTrackingView initialBookingKey={bookingKey} />
    </div>
  )
}
