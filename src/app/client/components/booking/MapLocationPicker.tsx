'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import ReusableModal from '@/components/layout/ReusableModal'
import { checkWater } from '@/lib/maps/waterCheck'
import { PH_RESTRICTION, PH_MIN_ZOOM } from '@/lib/philippines-map'
import {
  loadGoogleMapsScript,
  usePlacesAutocomplete,
  PlaceSuggestion,
  ResolvedPlace,
} from '@/lib/hooks/usePlacesAutoComplete'

const CYAN  = '#4DF9ED'
const RED   = '#f62626'
const BG    = '#0b0b14'
const PANEL = 'rgba(13,13,22,0.96)'

const DEFAULT_CENTER = { lat: 14.5995, lng: 120.9842 }

const DARK_MAP_STYLES = [
  { elementType: 'geometry',            stylers: [{ color: '#0d0d1c' }] },
  { elementType: 'labels.text.stroke',  stylers: [{ color: '#0d0d1c' }] },
  { elementType: 'labels.text.fill',    stylers: [{ color: '#6b7280' }] },
  { featureType: 'road',               elementType: 'geometry',         stylers: [{ color: '#1a1a2e' }] },
  { featureType: 'road',               elementType: 'geometry.stroke',  stylers: [{ color: '#252542' }] },
  { featureType: 'road.arterial',      elementType: 'labels.text.fill', stylers: [{ color: '#8b8b9a' }] },
  { featureType: 'road.highway',       elementType: 'geometry',         stylers: [{ color: '#1f1f3a' }] },
  { featureType: 'road.highway',       elementType: 'geometry.stroke',  stylers: [{ color: '#2d2d55' }] },
  { featureType: 'road.highway',       elementType: 'labels.text.fill', stylers: [{ color: CYAN }] },
  { featureType: 'water',              elementType: 'geometry',         stylers: [{ color: '#060612' }] },
  { featureType: 'water',              elementType: 'labels.text.fill', stylers: [{ color: '#3a3a5c' }] },
  { featureType: 'poi',                elementType: 'labels',           stylers: [{ visibility: 'on' }] },
  { featureType: 'poi.park',           elementType: 'geometry',         stylers: [{ color: '#0f1a0f' }] },
  { featureType: 'transit',            stylers: [{ visibility: 'on' }] },
  { featureType: 'administrative',     elementType: 'geometry',         stylers: [{ color: '#2a2a4a' }] },
  { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#9ca3af' }] },
]

export interface MapLocationPickerProps {
  mode: 'pickup' | 'dropoff'
  onConfirm: (place: ResolvedPlace) => void
  onClose?: () => void
  initialValue?: string
  /**
   * The pin already chosen for this field. The map opens on it, ready to
   * confirm as is, instead of jumping to the device's location.
   */
  initialCoords?: { lat: number; lng: number } | null
  /**
   * Checks the pin against the booking's other stops before it is set.
   * error = it can't be used (same place as another stop); warning = allowed,
   * shown in the confirmation (very close to another stop).
   */
  checkPlace?: (place: ResolvedPlace) => { error?: string; warning?: string }
}

const LocationIcon = ({ color }: { color: string }) => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round">
    <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
    <circle cx="12" cy="10" r="3" />
  </svg>
)

const CrosshairIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
  </svg>
)

const ArrowLeftIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="m15 18-6-6 6-6" />
  </svg>
)

async function checkIsPhilippines(
  geocoder: google.maps.Geocoder,
  lat: number,
  lng: number
): Promise<boolean> {
  const result = await geocoder.geocode({ location: { lat, lng } })
  const first  = result.results[0]
  if (!first) return false
  const country = first.address_components.find(c => c.types.includes('country'))
  return country?.short_name === 'PH'
}

async function isPhilippines(
  geocoder: google.maps.Geocoder,
  lat: number,
  lng: number
): Promise<{ isPH: boolean; address: string }> {
  const result = await geocoder.geocode({ location: { lat, lng } })
  const first  = result.results[0]
  if (!first) return { isPH: false, address: '' }
  const country = first.address_components.find(c => c.types.includes('country'))
  return {
    isPH:    country?.short_name === 'PH',
    address: first.formatted_address,
  }
}

export default function MapLocationPicker({
  mode,
  onConfirm,
  onClose,
  initialValue = '',
  initialCoords = null,
  checkPlace,
}: MapLocationPickerProps) {
  const mapDivRef   = useRef<HTMLDivElement>(null)
  const mapRef      = useRef<google.maps.Map | null>(null)
  const geocoderRef = useRef<google.maps.Geocoder | null>(null)
  const searchRef   = useRef<HTMLDivElement>(null)
  const lastValidCenter = useRef<{ lat: number; lng: number }>(initialCoords ?? DEFAULT_CENTER)
  const skipNextDragEndRef = useRef(false)
  // Read once when the map is built; later prop changes don't move the map.
  const initialCoordsRef = useRef(initialCoords)
  // Each pin move gets a number; an answer for an older move is dropped.
  const checkSeqRef = useRef(0)

  const [address,     setAddress]     = useState(initialValue)
  const [coords,      setCoords]      = useState<{ lat: number; lng: number } | null>(
    initialCoords && initialValue ? initialCoords : null,
  )
  const [isDragging,  setIsDragging]  = useState(false)
  const [isGeocoding, setIsGeocoding] = useState(false)
  const [mapReady,    setMapReady]    = useState(false)
  const [searchQuery, setSearchQuery] = useState(initialValue)
  const [showSugg,    setShowSugg]    = useState(false)
  const [outOfBounds, setOutOfBounds] = useState(false)
  // The pin is on the sea, a lake or a river: no truck can get there.
  const [inWater,     setInWater]     = useState(false)
  // Set Location → a pop-up: the reason it can't be used, or the confirmation.
  const [placeError,  setPlaceError]  = useState<string | null>(null)
  const [pending,     setPending]     = useState<{ place: ResolvedPlace; warning?: string } | null>(null)

  const { suggestions, onInputChange, resolvePlace } = usePlacesAutocomplete({
    includedPrimaryTypes:  [],
    componentRestrictions: { country: 'ph' },
  })

  const pinColor    = mode === 'pickup' ? CYAN : RED
  const label       = mode === 'pickup' ? 'Pickup' : 'Drop-off'
  const confirmText = mode === 'pickup' ? 'Set Pickup Location' : 'Set Drop-off Location'
  const placeholder = mode === 'pickup'
    ? 'Search pickup address or place…'
    : 'Search drop-off address or place…'

  const reverseGeocode = useCallback(async (lat: number, lng: number) => {
    if (!geocoderRef.current) return
    const seq = ++checkSeqRef.current
    setIsGeocoding(true)
    setCoords(null)
    try {
      const [{ isPH, address: addr }, water] = await Promise.all([
        isPhilippines(geocoderRef.current, lat, lng),
        checkWater(lat, lng),
      ])
      if (seq !== checkSeqRef.current) return
      if (!isPH) {
        mapRef.current?.panTo(lastValidCenter.current)
        setOutOfBounds(true)
        setInWater(false)
        setAddress('')
        setCoords(null)
        setSearchQuery('')
        return
      }
      // Left where it is, so the client can drag it a little onto the shore.
      if (water === 'water') {
        setOutOfBounds(false)
        setInWater(true)
        setAddress('')
        setCoords(null)
        setSearchQuery('')
        return
      }
      lastValidCenter.current = { lat, lng }
      setOutOfBounds(false)
      setInWater(false)
      setAddress(addr || `${lat.toFixed(6)}, ${lng.toFixed(6)}`)
      setCoords({ lat, lng })
      setSearchQuery(addr || `${lat.toFixed(6)}, ${lng.toFixed(6)}`)
    } catch {
      if (seq !== checkSeqRef.current) return
      mapRef.current?.panTo(lastValidCenter.current)
      setOutOfBounds(true)
      setInWater(false)
      setAddress('')
      setCoords(null)
      setSearchQuery('')
    } finally {
      if (seq === checkSeqRef.current) setIsGeocoding(false)
    }
  }, [])

  /**
   * A place picked from the search list or tapped on the map: the map moves
   * there and the address is set, unless the place is in water (e.g. "Manila
   * Bay"), which shows the water message instead.
   */
  const applyResolvedPlace = useCallback(async (c: { lat: number; lng: number }, addr: string) => {
    const seq = ++checkSeqRef.current
    skipNextDragEndRef.current = true
    mapRef.current?.setCenter(c)
    mapRef.current?.setZoom(17)
    setCoords(null)
    setIsGeocoding(true)
    const water = await checkWater(c.lat, c.lng)
    if (seq !== checkSeqRef.current) return
    setIsGeocoding(false)
    setOutOfBounds(false)
    if (water === 'water') {
      setInWater(true)
      setAddress('')
      setSearchQuery('')
      return
    }
    lastValidCenter.current = c
    setInWater(false)
    setAddress(addr)
    setCoords(c)
    setSearchQuery(addr)
  }, [])

  useEffect(() => {
    if (!mapDivRef.current) return
    let cancelled      = false
    let clickListener:     google.maps.MapsEventListener | null = null
    let dragStartListener: google.maps.MapsEventListener | null = null
    let dragEndListener:   google.maps.MapsEventListener | null = null

    loadGoogleMapsScript().then(() => {
      if (cancelled || !mapDivRef.current) return

      geocoderRef.current = new google.maps.Geocoder()

      const saved = initialCoordsRef.current
      const map = new google.maps.Map(mapDivRef.current, {
        center:           saved ?? DEFAULT_CENTER,
        zoom:             saved ? 17 : 15,
        minZoom:          PH_MIN_ZOOM,
        restriction:      PH_RESTRICTION,
        disableDefaultUI: true,
        keyboardShortcuts: false,
        gestureHandling:  'greedy',
        clickableIcons:   true,
        styles:           DARK_MAP_STYLES as google.maps.MapTypeStyle[],
      })

      mapRef.current = map
      setMapReady(true)

      if (!saved) navigator.geolocation?.getCurrentPosition(
        async pos => {
          const c = { lat: pos.coords.latitude, lng: pos.coords.longitude }
          if (!geocoderRef.current) return
          const isPH = await checkIsPhilippines(geocoderRef.current, c.lat, c.lng)
          if (isPH) {
            lastValidCenter.current = c
            skipNextDragEndRef.current = true
            map.setCenter(c)
          }
        },
        () => { map.setCenter(DEFAULT_CENTER) }
      )

      dragStartListener = map.addListener('dragstart', () => {
        skipNextDragEndRef.current = false
        setIsDragging(true)
      })

      dragEndListener = map.addListener('dragend', () => {
        setIsDragging(false)
        if (skipNextDragEndRef.current) {
          skipNextDragEndRef.current = false
          return
        }
        const c = map.getCenter()
        if (!c) return
        reverseGeocode(c.lat(), c.lng())
      })

      clickListener = map.addListener('click', async (e: google.maps.MapMouseEvent) => {
        const placeId = (e as unknown as { placeId?: string | null }).placeId
        if (!placeId) return
        ;(e as unknown as { stop?: () => void }).stop?.()

        try {
          const resolved = await resolvePlace(placeId)
          if (resolved.latitude === null || resolved.longitude === null) return
          if (!geocoderRef.current) return

          const isPH = await checkIsPhilippines(
            geocoderRef.current,
            resolved.latitude,
            resolved.longitude
          )
          if (!isPH) { setInWater(false); setOutOfBounds(true); return }

          setShowSugg(false)
          await applyResolvedPlace({ lat: resolved.latitude, lng: resolved.longitude }, resolved.address)
        } catch (err) {
          console.error('Failed to resolve POI placeId:', err)
        }
      })
    })

    return () => {
      cancelled = true
      if (clickListener)     google.maps.event.removeListener(clickListener)
      if (dragStartListener) google.maps.event.removeListener(dragStartListener)
      if (dragEndListener)   google.maps.event.removeListener(dragEndListener)
    }
  }, [reverseGeocode, resolvePlace, applyResolvedPlace])

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node))
        setShowSugg(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const handleSuggestionSelect = useCallback(async (s: PlaceSuggestion) => {
    setShowSugg(false)
    try {
      const resolved = await resolvePlace(s.placeId)
      if (resolved.latitude === null || resolved.longitude === null) return
      if (!geocoderRef.current) return

      const isPH = await checkIsPhilippines(
        geocoderRef.current,
        resolved.latitude,
        resolved.longitude
      )
      if (!isPH) {
        setInWater(false)
        setOutOfBounds(true)
        setSearchQuery('')
        return
      }

      await applyResolvedPlace({ lat: resolved.latitude, lng: resolved.longitude }, resolved.address)
    } catch (err) {
      console.error('Failed to resolve suggestion:', err)
    }
  }, [resolvePlace, applyResolvedPlace])

  const handleUseMyLocation = useCallback(() => {
    navigator.geolocation?.getCurrentPosition(async pos => {
      const c = { lat: pos.coords.latitude, lng: pos.coords.longitude }
      if (!geocoderRef.current) return
      const isPH = await checkIsPhilippines(geocoderRef.current, c.lat, c.lng)
      if (!isPH) { setInWater(false); setOutOfBounds(true); return }
      skipNextDragEndRef.current = true
      mapRef.current?.setCenter(c)
      mapRef.current?.setZoom(17)
      reverseGeocode(c.lat, c.lng)
    })
  }, [reverseGeocode])

  const canConfirm = !!coords && !!address && !isGeocoding && !outOfBounds && !inWater
  const blocked    = outOfBounds || inWater

  // Set → checked against the other stops → asked to confirm → set.
  const handleConfirm = useCallback(() => {
    if (!canConfirm) return
    const place = { address, latitude: coords!.lat, longitude: coords!.lng }
    const check = checkPlace?.(place) ?? {}
    if (check.error) { setPlaceError(check.error); return }
    setPending({ place, warning: check.warning })
  }, [canConfirm, address, coords, checkPlace])

  return (
    <div
      className="relative w-full h-full overflow-hidden"
      style={{ background: BG, fontFamily: "var(--font-dm-sans), 'DM Sans', sans-serif" }}
    >

      <div ref={mapDivRef} className="absolute inset-0" />

      {!mapReady && (
        <div className="absolute inset-0 flex items-center justify-center z-10" style={{ background: BG }}>
          <div className="flex flex-col items-center gap-3">
            <div
              className="w-10 h-10 rounded-full border-2 border-t-transparent animate-spin"
              style={{ borderColor: `${pinColor}60`, borderTopColor: pinColor }}
            />
            <p className="text-xs" style={{ color: `${pinColor}80` }}>Loading map…</p>
          </div>
        </div>
      )}

      <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20">
        <div
          className="flex flex-col items-center"
          style={{
            transform:  isDragging ? 'translateY(-20px)' : 'translateY(0)',
            transition: 'transform 0.15s cubic-bezier(0.34,1.56,0.64,1)',
            filter:     isDragging
              ? `drop-shadow(0 8px 24px ${pinColor}80)`
              : `drop-shadow(0 4px 12px ${pinColor}60)`,
          }}
        >
          <div
            className="w-9 h-9 rounded-full flex items-center justify-center border-[3px] border-white"
            style={{ background: pinColor, boxShadow: `0 0 0 4px ${pinColor}30` }}
          >
            <div className="w-2.5 h-2.5 rounded-full bg-white" />
          </div>
          <div className="w-px h-6" style={{ background: 'linear-gradient(to bottom, white 0%, transparent 100%)' }} />
          {!isDragging && (
            <div
              className="w-2 h-1 rounded-full"
              style={{ background: 'rgba(0,0,0,0.5)', filter: 'blur(1.5px)', marginTop: '-1px' }}
            />
          )}
        </div>
      </div>

      <div className="absolute top-0 left-0 right-0 z-30 p-3 flex flex-col gap-2.5">
        <div className="flex items-center gap-2">
          {onClose && (
            <button
              onClick={onClose}
              className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0
                         text-white transition-opacity hover:opacity-70 active:opacity-50"
              style={{ background: PANEL, border: '1px solid rgba(255,255,255,0.08)' }}
            >
              <ArrowLeftIcon />
            </button>
          )}

          <div ref={searchRef} className="relative flex-1">
            <div
              className="flex items-center gap-2.5 px-3.5 py-3 rounded-2xl transition-all w-full"
              style={{
                background: PANEL,
                border:     `1px solid ${showSugg ? `${pinColor}50` : 'rgba(255,255,255,0.08)'}`,
              }}
            >
              <span style={{ flexShrink: 0 }}>
                <LocationIcon color={showSugg ? pinColor : 'rgba(255,255,255,0.3)'} />
              </span>

              <input
                className="flex-1 bg-transparent text-sm font-medium outline-none"
                style={{ color: '#fff', caretColor: pinColor }}
                placeholder={placeholder}
                value={searchQuery}
                onChange={e => {
                  setSearchQuery(e.target.value)
                  onInputChange(e.target.value)
                  setShowSugg(true)
                  setOutOfBounds(false)
                  setInWater(false)
                }}
                onFocus={() => suggestions.length > 0 && setShowSugg(true)}
              />

              {searchQuery && (
                <button
                  className="text-lg leading-none transition-opacity hover:opacity-70 flex-shrink-0"
                  style={{ color: 'rgba(255,255,255,0.35)' }}
                  onClick={() => {
                    setSearchQuery('')
                    onInputChange('')
                    setShowSugg(false)
                    setOutOfBounds(false)
                    setInWater(false)
                  }}
                >
                  ×
                </button>
              )}
            </div>

            {showSugg && suggestions.length > 0 && (
              <div
                className="absolute top-full left-0 right-0 mt-1.5 rounded-2xl overflow-hidden shadow-2xl z-50"
                style={{
                  background:     PANEL,
                  border:         '1px solid rgba(255,255,255,0.07)',
                  backdropFilter: 'blur(16px)',
                  WebkitBackdropFilter: 'blur(16px)',
                  maxHeight:      240,
                  overflowY:      'auto',
                }}
              >
                {suggestions.map((s, i) => (
                  <button
                    key={s.placeId}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left
                               transition-colors hover:bg-white/5 active:bg-white/10"
                    style={{ borderBottom: i < suggestions.length - 1 ? '1px solid rgba(255,255,255,0.05)' : 'none' }}
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => handleSuggestionSelect(s)}
                  >
                    <div
                      className="w-7 h-7 rounded-xl flex items-center justify-center flex-shrink-0"
                      style={{ background: `${pinColor}15` }}
                    >
                      <LocationIcon color={pinColor} />
                    </div>
                    <span className="text-sm truncate" style={{ color: 'rgba(255,255,255,0.75)' }}>{s.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div
        className="absolute bottom-0 left-0 right-0 z-30 p-4 flex flex-col gap-3"
        style={{ background: `linear-gradient(to top, ${BG} 70%, transparent)` }}
      >
        <button
          className="self-end flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium
                     transition-opacity hover:opacity-70 active:opacity-50"
          style={{
            background: 'rgba(255,255,255,0.06)',
            border:     '1px solid rgba(255,255,255,0.1)',
            color:      'rgba(255,255,255,0.6)',
          }}
          onClick={handleUseMyLocation}
        >
          <CrosshairIcon />
          Current location
        </button>

        <div
          className="flex items-start gap-3 p-4 rounded-2xl transition-colors"
          style={{
            background: blocked ? 'rgba(246,38,38,0.07)' : 'rgba(255,255,255,0.05)',
            border:     `1px solid ${blocked ? 'rgba(246,38,38,0.25)' : 'rgba(255,255,255,0.07)'}`,
          }}
        >
          <div
            className="w-2 h-2 rounded-full mt-1.5 flex-shrink-0"
            style={{
              backgroundColor: blocked ? RED : pinColor,
              boxShadow:       `0 0 6px ${blocked ? RED : pinColor}`,
            }}
          />
          <div className="flex-1 min-w-0">
            <p
              className="text-[10px] mb-1 font-semibold uppercase tracking-widest"
              style={{ color: 'rgba(255,255,255,0.35)' }}
            >
              {label}
            </p>
            {outOfBounds ? (
              <p className="text-sm font-medium leading-snug" style={{ color: RED }}>
                Location must be within the Philippines
              </p>
            ) : inWater && !isGeocoding ? (
              <p className="text-sm font-medium leading-snug" style={{ color: RED }}>
                This spot is in the water. Move the pin onto land where a truck can stop.
              </p>
            ) : isGeocoding ? (
              <div className="flex items-center gap-2">
                <div
                  className="w-3.5 h-3.5 rounded-full border border-t-transparent animate-spin flex-shrink-0"
                  style={{ borderColor: `${pinColor}60`, borderTopColor: pinColor }}
                />
                <span className="text-sm" style={{ color: 'rgba(255,255,255,0.35)' }}>Finding address…</span>
              </div>
            ) : (
              <p
                className="text-sm font-medium leading-snug"
                style={{ color: address ? '#fff' : 'rgba(255,255,255,0.3)' }}
              >
                {address || 'Drag the map to pin a location'}
              </p>
            )}
          </div>
        </div>

        <button
          className="w-full py-4 rounded-2xl text-sm font-bold tracking-wide transition-all active:scale-[0.98]"
          style={{
            background:    !canConfirm
              ? 'rgba(255,255,255,0.07)'
              : `linear-gradient(135deg, ${pinColor} 0%, ${pinColor}bb 100%)`,
            color:         !canConfirm ? 'rgba(255,255,255,0.25)' : BG,
            cursor:        !canConfirm ? 'not-allowed' : 'pointer',
            boxShadow:     !canConfirm ? 'none' : `0 4px 24px ${pinColor}40`,
            letterSpacing: '0.02em',
          }}
          disabled={!canConfirm}
          onClick={handleConfirm}
        >
          {confirmText}
        </button>
      </div>

      {/* Over the full-screen map (z-[100]). */}
      <ReusableModal
        open={!!placeError}
        zClassName="z-[120]"
        title="Can't Use This Location"
        description={placeError ?? undefined}
        hideCancel
        confirmLabel="Choose Another"
        onCancel={() => setPlaceError(null)}
        onConfirm={() => setPlaceError(null)}
      />
      <ReusableModal
        open={!!pending}
        zClassName="z-[120]"
        title={mode === 'pickup' ? 'Set Pickup Location?' : 'Set Drop-off Location?'}
        description={pending
          ? `${pending.place.address}${pending.warning ? `\n\n${pending.warning}` : ''}`
          : undefined}
        cancelLabel="Back"
        confirmLabel="Set Location"
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (!pending) return
          const place = pending.place
          setPending(null)
          onConfirm(place)
        }}
      />
    </div>
  )
}