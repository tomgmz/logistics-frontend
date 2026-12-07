/**
 * Is this map point in water (sea, bay, lake, river)?
 *
 * Google has no "is this land?" service. This reads the map itself: a tiny
 * Static Maps image of the point at street zoom, drawn with every feature
 * black, water pure blue and no labels, and looks at the pixels under the
 * pin. A bridge or pier is drawn over the water, so it counts as land.
 *
 * 'unknown' = the image couldn't be read (Static Maps API not enabled on the
 * key, no signal, timeout). Callers let the pin through then, so a Google
 * outage never blocks a booking.
 */

const KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? ''

export type WaterCheck = 'water' | 'land' | 'unknown'

const SIZE = 21                     // px; the pin is the centre pixel
const ZOOM = 19                     // about 0.3 m per pixel in the Philippines
const TIMEOUT_MS = 6000

const cache = new Map<string, WaterCheck>()

function staticMapUrl(lat: number, lng: number): string {
  const params = [
    `center=${lat.toFixed(6)},${lng.toFixed(6)}`,
    `zoom=${ZOOM}`,
    `size=${SIZE}x${SIZE}`,
    'scale=1',
    'format=png',
    'maptype=roadmap',
    'style=element:labels|visibility:off',
    'style=element:geometry|color:0x000000',
    'style=feature:water|element:geometry|color:0x0000ff',
    `key=${KEY}`,
  ]
  return `https://maps.googleapis.com/maps/api/staticmap?${params.join('&')}`
}

function isWaterPixel(r: number, g: number, b: number): boolean {
  return b > 180 && r < 80 && g < 80
}

let warned = false

/** Says once in the console why the check is off (e.g. API not enabled). */
function warnOnce(reason: string) {
  if (warned) return
  warned = true
  console.warn(`[water check] off, pins are not checked for water: ${reason}`)
}

function loadBlobImage(blob: Blob): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const objectUrl = URL.createObjectURL(blob)
    const img = new Image()
    img.onload  = () => { URL.revokeObjectURL(objectUrl); resolve(img) }
    img.onerror = () => { URL.revokeObjectURL(objectUrl); resolve(null) }
    img.src = objectUrl
  })
}

/**
 * fetch, not <img>, so a refusal from Google (key not allowed, API not
 * enabled) can be read and logged. Google sends Access-Control-Allow-Origin: *.
 */
async function readImage(url: string): Promise<HTMLImageElement | null> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { mode: 'cors', signal: controller.signal })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      warnOnce(`Static Maps answered ${res.status}. ${text.trim().slice(0, 300)}`)
      return null
    }
    const blob = await res.blob()
    if (!blob.type.startsWith('image/')) {
      warnOnce(`Static Maps sent ${blob.type || 'no type'} instead of an image`)
      return null
    }
    return await loadBlobImage(blob)
  } catch (err) {
    warnOnce(err instanceof Error ? err.message : 'request failed')
    return null
  } finally {
    window.clearTimeout(timer)
  }
}

export async function checkWater(lat: number, lng: number): Promise<WaterCheck> {
  if (!KEY || typeof document === 'undefined') return 'unknown'

  // ~1 m grid: the same spot dragged back and forth isn't fetched again.
  const key = `${lat.toFixed(5)},${lng.toFixed(5)}`
  const known = cache.get(key)
  if (known) return known

  const img = await readImage(staticMapUrl(lat, lng))
  if (!img || img.naturalWidth < 3 || img.naturalHeight < 3) return 'unknown'

  try {
    const canvas = document.createElement('canvas')
    canvas.width  = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return 'unknown'
    ctx.drawImage(img, 0, 0)

    // The 3×3 block under the pin (about 1 m across); most of it must be water.
    const cx = Math.floor(canvas.width / 2)
    const cy = Math.floor(canvas.height / 2)
    const { data } = ctx.getImageData(cx - 1, cy - 1, 3, 3)
    let water = 0
    for (let i = 0; i < data.length; i += 4) {
      if (isWaterPixel(data[i], data[i + 1], data[i + 2])) water++
    }
    const result: WaterCheck = water >= 5 ? 'water' : 'land'
    cache.set(key, result)
    return result
  } catch {
    // A canvas tainted by a missing CORS header throws on getImageData.
    return 'unknown'
  }
}
