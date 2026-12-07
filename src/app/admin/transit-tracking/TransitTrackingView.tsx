'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { APIProvider, Map, AdvancedMarker, useMap } from '@vis.gl/react-google-maps'
import { PH_RESTRICTION, PH_MIN_ZOOM } from '@/lib/philippines-map'
import SearchIcon from '@mui/icons-material/Search'
import RefreshIcon from '@mui/icons-material/Refresh'
import CloseIcon from '@mui/icons-material/Close'
import LocalShippingIcon from '@mui/icons-material/LocalShipping'
import ListIcon from '@mui/icons-material/FormatListBulleted'
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown'

import { DirectionsRenderer } from '@/components/map/DirectionsRenderer'
import { DetailsPanelContent } from '@/components/map/DetailsPanelContent'
import { statusColor } from '@/components/map/status.colors'
import { PALETTE } from '@/lib/palette'
import { useAuthStore } from '@/lib/store/auth.store'
import { useRouteMap } from '@/lib/hooks/useRouteMap'
import type { BookingWithRelations } from '@/lib/types/booking-relations'
import type { OptimizedStop, OptimizeRouteResponse } from '@/app/types/maps/routemap.types'
import { bookingRef } from '@/lib/booking'
import { bookingPlate } from '@/lib/booking-plate'
import { useLiveDriverPosition } from '@/lib/hooks/useLiveDriverPosition'
import { LiveTruckMarker } from '@/components/map/LiveTruckMarker'
import { useFleetPositions } from '@/lib/hooks/useFleetPositions'
import { useRouteChanged } from '@/hooks/useRouteChanged'
import { useLiveTable } from '@/lib/hooks/useLiveTable'
import { pauseReasonLabel } from '@/lib/pause-reasons'
import { useLiveRoute, LiveRoutePolyline, FollowTruck, remainingStops } from '@/components/map/LiveRoute'
import { RouteStepper, bookingRouteSteps, dropoffSummary } from '@/components/map/RouteStepper'
import { formatDuration } from '@/lib/duration'
import SearchClearButton from '@/components/ui/SearchClearButton'
import StatusFilterDropdown, { filterByStatus, type StatusFilter } from '@/components/map/StatusFilterDropdown'
import { Tip } from '@/components/ui/tooltip'
import { useResolvedBookingKey } from '@/lib/booking-url'

const GOOGLE_MAPS_KEY    = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY
const GOOGLE_MAPS_MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID

/** Metro Manila — where the map sits before there is anything to fit it to. */
const DEFAULT_CENTER = { lat: 14.5995, lng: 120.9842 }

/** What the map shows: every truck on the road, or one booking's route and truck. */
type MapMode = 'all' | 'single'

// Status labels stay Alegreya Sans SC; everything else on Transit Tracking is
// Darker Grotesque (user 2026-11-13), also inside the shared map components
// through --map-font.
const SC = { fontFamily: "var(--font-alegreya-sc), 'Alegreya Sans SC', sans-serif" } as const
const DATA = { fontFamily: "var(--font-darker), 'Darker Grotesque', sans-serif" } as const
const PAGE_FONT = { ...DATA, ['--map-font' as string]: "var(--font-darker), 'Darker Grotesque'" } as CSSProperties


function fmtStatus(s: string) {
  return s.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
}

function getEncodedPolyline(routeData: OptimizeRouteResponse | null): string | null {
  if (!routeData) return null
  const ext = routeData as OptimizeRouteResponse & { encoded_polyline?: string; encodedPolyline?: string }
  return ext.encoded_polyline ?? ext.encodedPolyline ?? null
}


function TransitBookingRow({
  booking,
  selected,
  loading,
  onClick,
}: {
  booking:  BookingWithRelations
  selected: boolean
  loading:  boolean
  onClick:  () => void
}) {
  // The driver paused it: say so instead of a plain "In transit", in amber.
  const pausedReason    = (booking as { paused_at?: string | null }).paused_at
    ? ((booking as { pause_reason?: string | null }).pause_reason ?? 'other')
    : null
  // Running late (delay.scheduler) and not paused: orange, with the minutes.
  const delayed         = !pausedReason && !!(booking as { delayed_since?: string | null }).delayed_since
  const delayMin        = (booking as { delay_minutes?: number | null }).delay_minutes ?? null
  // Not moving / no location for 30 min (vehicle-idle.scheduler), not yet
  // checked with the driver: red, ahead of Delayed (it needs a call now).
  const idle            = booking as { stopped_since?: string | null; stopped_checked_at?: string | null; no_location_since?: string | null; no_location_checked_at?: string | null }
  const idleLabel       = pausedReason || booking.status !== 'in_transit' ? null
    : idle.no_location_since && !idle.no_location_checked_at ? 'No location'
    : idle.stopped_since && !idle.stopped_checked_at ? 'Not moving'
    : null
  const color           = pausedReason ? '#ffea00' : idleLabel ? PALETTE.red : delayed ? '#FF7A30' : statusColor(booking.status)
  const label           = idleLabel ?? (delayed ? `Delayed${delayMin ? ` · ${formatDuration(delayMin)}` : ''}` : fmtStatus(booking.status))
  const origin          = booking.origin?.split(',')[0] ?? '—'
  const lastDestAddress = booking.booking_destinations?.[booking.booking_destinations.length - 1]?.address
  const steps = bookingRouteSteps(booking as Parameters<typeof bookingRouteSteps>[0])
  const plate           = bookingPlate(booking)
  // On the road, the card names the drop-off the truck is driving to now (it
  // follows the driver's "Go here next", live), not the last one on the list.
  const nextStep        = booking.status === 'in_transit'
    ? steps.slice(1).find((s) => s.active)
    : undefined
  const dest            = (nextStep?.title ?? lastDestAddress)?.split(',')[0] ?? '—'

  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileHover={{ x: 2 }}
      className="w-full text-left border-0 outline-none cursor-pointer relative overflow-hidden rounded-lg mb-1"
      style={{
        background:  selected ? 'rgba(66,66,66,0.35)' : 'rgba(10,10,10,0.2)',
        borderLeft:  `3px solid ${selected ? color : 'transparent'}`,
        padding:     '12px 12px 10px',
        transition:  'background 0.15s',
      }}
    >
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center z-[1]" style={{ background: 'rgba(10,10,10,0.65)' }}>
          <div className="w-4 h-4 border-2 border-t-transparent rounded-full animate-spin" style={{ borderColor: color }} />
        </div>
      )}

      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-[11px] font-mono font-bold text-white/70 truncate">
          {bookingRef(booking)}
          {plate && <span className="text-white/45"> · {plate}</span>}
        </span>
        <span className="text-[11px] font-bold shrink-0" style={{ ...SC, color }}>
          {pausedReason ? `Paused · ${pauseReasonLabel(pausedReason)}` : label}
        </span>
      </div>

      <div className="flex items-center gap-2.5 mb-2 px-0.5">
        <div className="flex-1 min-w-0">
          <RouteStepper steps={steps} compact live={booking.status === 'in_transit'} />
        </div>
        <span className="shrink-0 text-[10px] tabular-nums text-white/45">{dropoffSummary(steps)}</span>
      </div>

      <div className="flex justify-between items-end gap-2">
        <span className="text-white text-[12px] truncate max-w-[50%]" style={DATA}>{origin}</span>
        <div className="text-right min-w-0">
          {nextStep && (
            <div className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--color-cyan)' }}>Heading to</div>
          )}
          <div className="text-white text-[12px] truncate max-w-[120px]" style={DATA} title={nextStep?.title ?? lastDestAddress}>{dest}</div>        </div>
      </div>
    </motion.button>
  )
}

function RouteMarkers({
  routeData,
  stops,
}: {
  routeData:  OptimizeRouteResponse
  stops:      OptimizedStop[]
}) {
  return (
    <>
      <AdvancedMarker position={{ lat: routeData.origin.latitude, lng: routeData.origin.longitude }} title={routeData.origin.address}>
        <div
          className="text-[10px] font-black px-2.5 py-1 rounded-full shadow-lg border flex items-center gap-1"
          style={{
            background:  'var(--color-bg)',
            borderColor: 'var(--color-cyan)',
            color:       'var(--color-cyan)',
            boxShadow:   '0 0 12px rgba(77,249,237,0.35)',
          }}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-cyan)]" />
          PICKUP
        </div>
      </AdvancedMarker>

      {stops.map((stop) => {
        const bg = stop.status === 'delivered' ? '#3af626' : stop.status === 'failed' ? '#f62626' : '#4df9ed'
        return (
          <AdvancedMarker
            key={stop.destination_id}
            position={{ lat: stop.latitude, lng: stop.longitude }}
            title={`#${stop.optimized_sequence_order} — ${stop.address}`}
          >
            <div className="flex flex-col items-center">
              <div
                className="w-7 h-7 rounded-full border-2 border-white flex items-center justify-center font-black text-[11px] text-black leading-none"
                style={{ background: bg, boxShadow: `0 2px 8px ${bg}66` }}
              >
                {stop.optimized_sequence_order}
              </div>
              <div
                className="w-0 h-0 -mt-px"
                style={{
                  borderLeft:  '5px solid transparent',
                  borderRight: '5px solid transparent',
                  borderTop:   `7px solid ${bg}`,
                }}
              />
            </div>
          </AdvancedMarker>
        )
      })}

    </>
  )
}

/**
 * Frame the given points once per `fitKey`, not on every update — refitting on
 * each position would yank the map out from under someone who has panned or
 * zoomed in on one truck.
 */
function FitBounds({ fitKey, points }: { fitKey: string | null; points: { lat: number; lng: number }[] }) {
  const map    = useMap()
  const fitted = useRef<string | null>(null)

  useEffect(() => {
    if (!map || !fitKey || points.length === 0 || fitted.current === fitKey) return
    fitted.current = fitKey
    if (points.length === 1) {
      map.panTo(points[0])
      map.setZoom(14)
      return
    }
    const bounds = new google.maps.LatLngBounds()
    points.forEach((p) => bounds.extend(p))
    map.fitBounds(bounds, 64)
  }, [map, fitKey, points])

  return null
}

/**
 * initialBookingKey: `?booking=<code>` (masked, lib/booking-url.ts) from the address (Booking
 * Management's "Track the live location in Transit Tracking" link), opened on
 * its own route as a tap on the list does.
 */
export default function TransitTrackingView({ initialBookingKey }: { initialBookingKey?: string }) {
  const startId  = useResolvedBookingKey(initialBookingKey)
  const routeMap = useRouteMap(startId ?? null)
  const { loadBookings: rmLoad, select: rmSelect, clear: rmClear, refreshRoute: rmRefresh, reloadRoute: rmReload } = routeMap
  const user     = useAuthStore((s) => s.user)

  const bookings        = routeMap.bookings
  // Which trucks on the fleet map are paused, so their label says so.
  const pausedBookingIds = useMemo(
    () => new Set(bookings.filter((b) => (b as { paused_at?: string | null }).paused_at).map((b) => String(b.booking_id))),
    [bookings],
  )
  const listLoading     = routeMap.listLoading
  const listError       = routeMap.listError
  const selectedId      = routeMap.selectedId
  const routeData       = routeMap.routeData
  const bookingDetail   = routeMap.bookingDetail
  const stops           = routeMap.stops
  const encodedPolyline = routeMap.encodedPolyline
  const detailLoading   = routeMap.detailLoading
  const detailError     = routeMap.detailError

  const [search,        setSearch]        = useState('')
  const [activeFilter,  setActiveFilter]  = useState<StatusFilter>('all')
  const [detailOpen,    setDetailOpen]    = useState(true)
  // Phones only: the list is a full-screen sheet over the map, opened from the
  // "Bookings" button. On lg+ it is always the left column.
  const [listOpen,      setListOpen]      = useState(false)
  const [totalDuration, setTotalDuration] = useState(0)
  const [mapMode,       setMapMode]       = useState<MapMode>('all')
  const [following,     setFollowing]     = useState(true)

  // The booking from the address, once looked up: show its route, not the fleet.
  const [openedStart, setOpenedStart] = useState<string | null>(null)
  if (startId && startId !== openedStart) {
    setOpenedStart(startId)
    setMapMode('single')
    setDetailOpen(true)
    setFollowing(true)
  }

  const fleet = useFleetPositions()

  const loadBookings = useCallback(() => {
    rmLoad()
  }, [rmLoad])

  useEffect(() => { if (!user) return; loadBookings() }, [loadBookings, user])
  // Live: a pause starting or ending, a stop confirmed — the cards follow
  // without a reload (DB triggers broadcast on live:bookings).
  // The open booking too (pause, delay, call time, status), not only its route
  // (useRouteChanged below). Reads stored data; no Google call.
  // live:trucks too: a plate corrected in Vehicle Management shows on the card.
  useLiveTable(['live:bookings', 'live:trucks'], () => { if (user) { loadBookings(); rmRefresh() } })

  const searchFiltered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return bookings
    return bookings.filter((b) =>
      b.origin?.toLowerCase().includes(q) ||
      b.status?.toLowerCase().includes(q) ||
      b.truck_type_needed?.toLowerCase().includes(q) ||
      b.booking_destinations?.some((d: { address: string }) => d.address.toLowerCase().includes(q))
    )
  }, [bookings, search])

  const filteredList = useMemo(() => filterByStatus(searchFiltered, activeFilter), [searchFiltered, activeFilter])

  // The driver loaded a run, confirmed a drop-off or chose which one to do
  // next: re-read the route so the stepper shows where the truck is heading.
  useRouteChanged(selectedId, () => { rmRefresh() })

  const selectBooking = useCallback((bookingId: string) => {
    if (selectedId === bookingId) return
    setListOpen(false)
    rmSelect(bookingId)
    setTotalDuration(0)
    setDetailOpen(true)
    setMapMode('single')
    setFollowing(true)
  }, [rmSelect, selectedId])

  const clearSelected = useCallback(() => {
    rmClear()
    setDetailOpen(true)
    setMapMode('all')
  }, [rmClear])

  const encoded          = routeData ? getEncodedPolyline(routeData) : null
  const resolvedDuration = encoded ? (routeData?.total_duration ?? 0) * 60 : totalDuration

  const completedStops     = stops.filter((s) => s.status === 'delivered').length
  const totalStops         = stops.length

  // Only a booking on the road can have a live position; anything else would
  // open a channel and poll an endpoint that can only answer null.
  const isInTransit = bookingDetail?.status === 'in_transit'
  const live = useLiveDriverPosition(selectedId, isInTransit)

  // While the truck is on the road the map draws the route Google gives from
  // where it actually is, not the line planned before it left — see LiveRoute.
  const showSingleMode = mapMode === 'single' && !!selectedId
  const etaIdsKey = [...live.etaByStop.keys()].join(',')
  const remaining = useMemo(
    () => remainingStops(stops, new Set(etaIdsKey ? etaIdsKey.split(',') : [])),
    [stops, etaIdsKey],
  )
  const liveRoute = useLiveRoute({
    enabled: isInTransit && showSingleMode,
    latest:  live.latest,
    stops:   remaining,
  })
  const showLiveRoute = isInTransit && !!live.latest
  const latestPoint = live.latest ? { lat: live.latest.latitude, lng: live.latest.longitude } : null

  const detailPanel = routeData && bookingDetail ? (
    <DetailsPanelContent
      routeData={{
        ...routeData,
        total_duration: resolvedDuration > 0 ? Math.floor(resolvedDuration / 60) : routeData.total_duration,
      }}
      bookingDetail={bookingDetail}
      completedStops={completedStops}
      totalStops={totalStops}
      etaByStop={live.etaByStop}
      nextEta={live.nextEta}
    />
  ) : detailLoading ? (
    <div className="flex flex-col items-center justify-center py-16 gap-3">
      <div className="w-10 h-10 border-2 border-t-transparent rounded-full animate-spin" style={{ borderColor: 'var(--color-cyan)' }} />
      <p className="text-white/45 text-sm">Loading route and booking…</p>
    </div>
  ) : detailError ? (
    <div className="p-4 text-center">
      <p className="text-red-400 text-sm mb-3">{detailError}</p>
      <button
        type="button"
        onClick={() => { void rmReload() }}
        className="text-[13px] border px-4 py-2 rounded-lg transition-colors"
        style={{ color: 'var(--color-cyan)', borderColor: 'rgba(77,249,237,0.3)' }}
      >
        Retry
      </button>
    </div>
  ) : (
    <p className="text-sm text-white/45 text-center py-8">Select a booking to view route and delivery details.</p>
  )

  const showSingle = showSingleMode

  // Framing: every truck when showing the fleet, the route when showing one
  // booking. Recomputed every render on purpose — FitBounds only acts when the
  // key changes, so a moving truck never refits the map.
  const fleetPoints  = fleet.trucks.map((t) => t.position)
  const singlePoints = routeData
    ? [
        { lat: routeData.origin.latitude, lng: routeData.origin.longitude },
        ...stops.map((st) => ({ lat: st.latitude, lng: st.longitude })),
      ]
    : []
  const fitKey = showSingle
    ? (routeData ? `single:${selectedId}` : null)
    : (fleetPoints.length > 0 ? 'all' : null)

  const mapInner = (
    <Map
      mapId={GOOGLE_MAPS_MAP_ID}
      restriction={PH_RESTRICTION}
      minZoom={PH_MIN_ZOOM}
      defaultCenter={DEFAULT_CENTER}
      defaultZoom={11}
      gestureHandling="greedy"
      className="w-full h-full min-h-[240px]"
      // No controls and no "Keyboard shortcuts" link; the map is still
      // pannable/zoomable by gesture and wheel. Google's logo, "Map data" and
      // "Terms" stay: the Maps Platform Terms require them.
      disableDefaultUI
      keyboardShortcuts={false}
    >
      <FitBounds fitKey={fitKey} points={showSingle ? singlePoints : fleetPoints} />

      {showSingle ? (
        routeData && (
          <>
            <RouteMarkers routeData={routeData} stops={stops} />
            {isInTransit && (
              <LiveTruckMarker
                position={live.position}
                latest={live.latest}
                isStale={live.isStale}
                ageMs={live.ageMs}
                nextEta={live.nextEta}
                paused={!!bookingDetail?.paused_at}
                // The plate here too, as on the fleet view; the fleet row's
                // plate covers a detail still loading.
                caption={bookingPlate(bookingDetail)
                  ?? fleet.trucks.find((t) => t.latest.booking_id === selectedId)?.latest.plate_number
                  ?? null}
              />
            )}
            {showLiveRoute ? (
              <>
                <LiveRoutePolyline path={liveRoute} truck={live.position} />
                <FollowTruck position={latestPoint} following={following} onFollowingChange={setFollowing} />
              </>
            ) : (
              <DirectionsRenderer
                encodedPolyline={encodedPolyline}
                origin={routeData.origin}
                stops={stops}
                onDurations={(total) => { if (!encodedPolyline) setTotalDuration(total) }}
              />
            )}
          </>
        )
      ) : (
        fleet.trucks.map((t) => (
          <LiveTruckMarker
            key={t.latest.booking_id}
            position={t.position}
            latest={t.latest}
            isStale={t.isStale}
            ageMs={t.ageMs}
            nextEta={t.nextEta}
            paused={pausedBookingIds.has(t.latest.booking_id)}
            // Plate for company and vendor trucks alike (the fleet endpoint
            // reads a vendor's plate off its delivery); "No plate" only when
            // none was recorded.
            caption={t.latest.plate_number ?? 'No plate'}
            onClick={() => selectBooking(t.latest.booking_id)}
          />
        ))
      )}
    </Map>
  )

  const fleetEmpty = !showSingle && !fleet.loading && fleet.trucks.length === 0

  if (!GOOGLE_MAPS_KEY || !GOOGLE_MAPS_MAP_ID) {
    return (
      <div className="p-6 text-center text-white/70 text-sm">
        Maps are not configured. Set <code className="text-[var(--color-cyan)]">NEXT_PUBLIC_GOOGLE_MAPS_API_KEY</code>{' '}
        and <code className="text-[var(--color-cyan)]">NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID</code> in{' '}
        <code className="text-white/90">.env</code>.
      </div>
    )
  }

  return (
    <APIProvider apiKey={GOOGLE_MAPS_KEY}>
      <div className="flex flex-1 min-h-0 flex-col h-[calc(100dvh-70px)] lg:h-[calc(100dvh-60px)] overflow-hidden" style={PAGE_FONT}>
        {/* No header bar over the map (status badge dropped, as on RouteMap) and
            no Refresh: the list follows live:bookings (trips, stops and
            drop-offs signal it too since 20261030000000). */}
        <div className="flex flex-1 min-h-0 flex-col lg:flex-row overflow-hidden relative">
          {/* Phones: a full-screen sheet over the map, shown from the
              "Bookings" button, so the map keeps the whole screen. lg+: the
              left column, always shown. */}
          <aside
            className={`${listOpen ? 'flex' : 'hidden'} lg:flex absolute inset-0 z-30 lg:static lg:z-auto w-full lg:w-[300px] shrink-0 flex-col lg:border-r border-white/[0.07] bg-[var(--color-bg)] min-h-0`}
          >
            <div className="lg:hidden flex items-center justify-between px-3 pt-3 flex-shrink-0">
              <span className="text-white text-sm font-bold">Bookings</span>
              <button
                type="button"
                onClick={() => setListOpen(false)}
                className="w-8 h-8 rounded-full border border-white/10 flex items-center justify-center text-white/60 hover:bg-white/5"
                aria-label="Hide bookings"
              >
                <CloseIcon sx={{ fontSize: 16 }} />
              </button>
            </div>
            {/* Same search + "Status: …" picker as the client's tracking map
                (user 2026-11-14). Status words stay Alegreya Sans SC. */}
            <div className="px-3 pt-3 pb-2 flex-shrink-0">
              <div className="relative flex items-center gap-2 rounded-[10px] pl-3 pr-9 py-2.5" style={{ background: '#2a2828' }}>
                <SearchIcon sx={{ fontSize: 16, color: '#9f9c9c' }} />
                <input
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setActiveFilter('all') }}
                  placeholder="Search"
                  aria-label="Search"
                  className="bg-transparent border-none outline-none text-sm flex-1 min-w-0"
                  style={{ color: '#9f9c9c' }}
                />
                <SearchClearButton value={search} onClear={() => setSearch('')} />
              </div>
            </div>

            <div className="px-3 pb-2.5 flex-shrink-0" style={SC}>
              <StatusFilterDropdown value={activeFilter} onChange={setActiveFilter} bookings={searchFiltered} />
            </div>

            {/* overflow-x-hidden: a hovered card slides 2 px right (whileHover),
                which made the list scrollable sideways. */}
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-2 pb-3 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-white/10">
              {listLoading ? (
                <div className="flex flex-col items-center justify-center py-10 gap-2">
                  <div className="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin" style={{ borderColor: 'var(--color-cyan)' }} />
                  <p className="text-white/45 text-sm">Loading bookings…</p>
                </div>
              ) : listError ? (
                <div className="p-4 text-center">
                  <p className="text-red-400 text-sm mb-2">{listError}</p>
                  <button type="button" onClick={loadBookings} className="text-[var(--color-cyan)] text-sm inline-flex items-center gap-1">
                    <RefreshIcon sx={{ fontSize: 14 }} /> Retry
                  </button>
                </div>
              ) : filteredList.length === 0 ? (
                <p className="text-center text-white/45 text-sm py-8 px-2">No bookings with this status. Try &quot;All&quot; or change the search.</p>
              ) : (
                <AnimatePresence>
                  {filteredList.map((b, i) => (
                    <motion.div
                      key={b.booking_id}
                      initial={{ opacity: 0, x: -6 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: i * 0.02 }}
                    >
                      <TransitBookingRow
                        booking={b}
                        selected={selectedId === b.booking_id}
                        loading={detailLoading && selectedId === b.booking_id}
                        onClick={() => selectBooking(b.booking_id)}
                      />
                    </motion.div>
                  ))}
                </AnimatePresence>
              )}
            </div>

            {selectedId && (
              <button
                type="button"
                onClick={clearSelected}
                className="shrink-0 w-full py-2.5 text-[11px] font-bold uppercase tracking-wider border-t border-white/[0.07] text-[var(--color-cyan)] hover:bg-white/[0.03]"
              >
                Clear selection
              </button>
            )}
          </aside>

          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden relative">
            <div className="flex-1 min-h-0 relative bg-black">
              {mapInner}

              <button
                type="button"
                onClick={() => setListOpen(true)}
                className="lg:hidden absolute top-3 right-3 z-10 flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-[11px] font-bold text-white/80 shadow-lg"
                style={{ background: 'var(--color-bg)' }}
                aria-label="Show bookings"
              >
                <ListIcon sx={{ fontSize: 14 }} />
                Bookings ({filteredList.length})
              </button>

              <div
                className="absolute top-3 left-3 z-10 flex rounded-lg border border-white/10 overflow-hidden shadow-lg"
                style={{ background: 'var(--color-bg)' }}
                role="group"
                aria-label="What the map shows"
              >
                {([
                  { mode: 'all',    label: `All vehicles (${fleet.trucks.length})`, short: `All (${fleet.trucks.length})`, disabled: false },
                  { mode: 'single', label: 'Selected booking',                       short: 'Selected',                    disabled: !selectedId },
                ] as const).map(({ mode, label, short, disabled }) => {
                  const active = (mode === 'single') === showSingle
                  return (
                    <Tip label={disabled ? 'Select a booking from the list or a truck on the map' : undefined} key={mode}><button
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() => setMapMode(mode)}
                      className="px-3 py-2 text-[11px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-40"
                      style={{
                        background: active ? 'rgba(77,249,237,0.12)' : 'transparent',
                        color:      active ? 'var(--color-cyan)' : 'rgba(255,255,255,0.6)',
                      }}
                    >
                      {/* Short words on phones, so it fits beside "Bookings". */}
                      <span className="sm:hidden">{short}</span>
                      <span className="hidden sm:inline">{label}</span>
                    </button></Tip>
                  )
                })}
              </div>

              {fleetEmpty && (
                <div className="absolute inset-x-0 top-16 z-10 flex justify-center pointer-events-none">
                  <div className="flex items-center gap-2 rounded-full border border-white/10 bg-black/80 px-4 py-2">
                    <LocalShippingIcon sx={{ fontSize: 16, color: '#666' }} />
                    <span className="text-white/60 text-xs">
                      {fleet.error ?? 'No vehicles are on the road right now'}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <AnimatePresence>
              {detailOpen && (selectedId || detailLoading || detailError) && (
                <>
                  <motion.button
                    initial={{ opacity: 0, x: 10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 10 }}
                    transition={{ type: 'spring', damping: 26, stiffness: 220 }}
                    type="button"
                    onClick={() => setDetailOpen(false)}
                    className="hidden lg:flex absolute top-6 z-20 w-8 h-8 rounded-full border border-white/10 items-center justify-center hover:bg-white/5 text-white/60"
                    style={{ right: 'calc(min(440px, 100%) + 28px)', background: 'var(--color-bg)' }}
                    aria-label="Close details"
                  >
                    <CloseIcon sx={{ fontSize: 14 }} />
                  </motion.button>

                  <motion.aside
                    initial={{ x: 24, opacity: 0 }}
                    animate={{ x: 0, opacity: 1 }}
                    exit={{ x: 24, opacity: 0 }}
                    transition={{ type: 'spring', damping: 26, stiffness: 220 }}
                    // Phones: a bottom sheet over the map (at most 60% of it),
                    // hidden with the bar's button. lg+: the right-hand card.
                    className="absolute inset-x-0 bottom-0 max-h-[60%] lg:max-h-none lg:inset-x-auto lg:w-[min(440px,100%)] lg:top-3 lg:right-3 lg:bottom-3 z-20 lg:z-10 flex flex-col rounded-t-2xl lg:rounded-2xl border border-white/[0.08] shadow-2xl overflow-hidden"
                    style={{ background: 'var(--color-surface)' }}
                  >
                    <div className="lg:hidden flex items-center justify-between px-3 py-2 border-b border-white/[0.07] flex-shrink-0">
                      <span className="text-white/70 text-[12px] font-bold">Booking details</span>
                      <button
                        type="button"
                        onClick={() => setDetailOpen(false)}
                        className="flex items-center gap-1 rounded-full border border-white/10 px-2.5 py-1 text-[11px] font-bold text-white/60 hover:bg-white/5"
                        aria-label="Hide details"
                      >
                        <KeyboardArrowDownIcon sx={{ fontSize: 16 }} />
                        Hide
                      </button>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain scrollbar-thin scrollbar-thumb-white/10">
                      {detailPanel}
                    </div>
                  </motion.aside>
                </>
              )}
            </AnimatePresence>

            {!detailOpen && selectedId && (
              <button
                type="button"
                onClick={() => setDetailOpen(true)}
                className="absolute bottom-3 right-3 z-20 rounded-full border border-[var(--color-cyan)]/40 bg-black/80 px-4 py-2 text-xs font-bold uppercase tracking-wider text-[var(--color-cyan)] shadow-lg"
              >
                Details
              </button>
            )}
          </div>
        </div>
      </div>
    </APIProvider>
  )
}