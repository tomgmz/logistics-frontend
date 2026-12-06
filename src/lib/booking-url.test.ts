import { beforeEach, describe, expect, it, vi } from 'vitest'

// A plain stand-in for the API (not vi.fn: it reports a rejected promise it
// returns as a test failure even when the code under test handles it).
const api = vi.hoisted(() => ({
  calls: [] as string[],
  respond: (() => Promise.resolve({ data: {} })) as (url: string) => Promise<unknown>,
}))
vi.mock('@/lib/api/auth.api', () => ({ default: { get: (url: string) => { api.calls.push(url); return api.respond(url) } } }))
vi.mock('@/lib/toast', () => ({ appToast: { error: vi.fn() } }))

import { bookingQuery, bookingUrlKey, resolveBookingKey } from './booking-url'
import { maskId, unmaskId } from './masked-id'
import { maskId as backendMaskId, unmaskId as backendUnmaskId } from '../../../logistics-backend/src/lib/masked-id'

const ID  = '3f2a9c1e-7b44-4d2a-9e10-5c6d7e8f9a0b'
const REF = 'BK-202612-00001'

function randomUuid(): string {
  return crypto.randomUUID()
}

/** Plain base64url of the id's bytes: what a naive "mask" would be. */
function plainBase64(id: string): string {
  const bytes = Uint8Array.from(id.replace(/-/g, '').match(/../g)!.map((h) => parseInt(h, 16)))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

describe('booking link code', () => {
  it('is 22 URL-safe characters, never the id or the number', () => {
    const key = bookingUrlKey({ booking_id: ID, reference_number: REF })
    expect(key).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(key).not.toContain(ID)
    expect(key).not.toContain(ID.replace(/-/g, ''))
    expect(key).not.toContain('202612')
    expect(key).not.toBe(plainBase64(ID))
    expect(bookingQuery({ booking_id: ID, reference_number: REF })).toBe(`?booking=${key}`)
    expect(bookingQuery({ booking_id: ID, reference_number: REF }, 'resubmit')).toBe(`?resubmit=${key}`)
  })

  it('shows none of the id: no 6-character run of its hex, and not its plain base64', () => {
    for (let i = 0; i < 2000; i++) {
      const id  = randomUuid()
      const hex = id.replace(/-/g, '').toLowerCase()
      const key = bookingUrlKey({ booking_id: id, reference_number: REF })
      const low = key.toLowerCase()
      for (let j = 0; j + 6 <= hex.length; j++) expect(low).not.toContain(hex.slice(j, j + 6))
      expect(key).not.toBe(plainBase64(id))
      expect(plainBase64(id).slice(0, 6)).not.toBe(key.slice(0, 6))
    }
  })

  it('looks random: ids one character apart give unrelated codes', () => {
    const a = bookingUrlKey({ booking_id: '00000000-0000-4000-8000-000000000001', reference_number: null })
    const b = bookingUrlKey({ booking_id: '00000000-0000-4000-8000-000000000002', reference_number: null })
    const same = [...a].filter((ch, i) => b[i] === ch).length
    // Unrelated 64-symbol strings share about 22/64 ≈ 0.3 positions.
    expect(same).toBeLessThanOrEqual(4)
    // Character spread over many codes: close to uniform over the 64 symbols.
    const counts = new Map<string, number>()
    for (let i = 0; i < 2000; i++) for (const ch of bookingUrlKey({ booking_id: randomUuid(), reference_number: null }).slice(0, 21)) counts.set(ch, (counts.get(ch) ?? 0) + 1)
    expect(counts.size).toBe(64)
    const avg = (2000 * 21) / 64
    for (const n of counts.values()) expect(Math.abs(n - avg) / avg).toBeLessThan(0.25)
  })

  it('decodes back to the same id, and differs from other kinds', () => {
    for (let i = 0; i < 500; i++) {
      const id = randomUuid()
      const key = bookingUrlKey({ booking_id: id, reference_number: REF })
      expect(unmaskId('booking', key)).toBe(id)
      expect(maskId('client', id)).not.toBe(key)
    }
  })

  it('the backend (notifications, emails) makes the same code and reads it back', () => {
    for (let i = 0; i < 500; i++) {
      const id = randomUuid()
      expect(backendMaskId('booking', id)).toBe(maskId('booking', id))
      expect(backendUnmaskId('booking', maskId('booking', id))).toBe(id)
    }
  })

  it('falls back to the number only when there is no usable id', () => {
    expect(bookingUrlKey({ booking_id: '', reference_number: REF })).toBe('202612-00001')
  })
})

describe('opening a booking link', () => {
  beforeEach(() => { api.calls.length = 0 })

  it('a code reads the booking by its id', async () => {
    const id = randomUuid()
    api.respond = () => Promise.resolve({ data: { data: { booking_id: id, reference_number: REF } } })
    const r = await resolveBookingKey(maskId('booking', id))
    expect(api.calls).toEqual([`/booking/${id}`])
    expect(r).toEqual({ id, key: maskId('booking', id) })
  })

  it('an older number link still opens and is tidied to the code', async () => {
    const id = randomUuid()
    api.respond = () => Promise.resolve({ data: { data: { booking_id: id, reference_number: 'BK-202611-00193' } } })
    const r = await resolveBookingKey('202611-00193')
    expect(api.calls).toEqual(['/booking/resolve/202611-00193'])
    expect(r?.key).toBe(maskId('booking', id))
  })

  it('an older raw-id link still opens and is tidied to the code', async () => {
    const id = randomUuid()
    api.respond = () => Promise.resolve({ data: { data: { booking_id: id, reference_number: REF } } })
    const r = await resolveBookingKey(id)
    expect(api.calls).toEqual([`/booking/${id}`])
    expect(r?.key).toBe(maskId('booking', id))
  })

  it('an edited code is "not found", never another booking by accident', async () => {
    const key = maskId('booking', randomUuid())
    const edited = key.slice(0, 5) + (key[5] === 'A' ? 'B' : 'A') + key.slice(6)
    api.respond = () => Promise.reject({ response: { status: 404 } })
    expect(await resolveBookingKey(edited)).toBeNull()
    expect(api.calls).toEqual([`/booking/${unmaskId('booking', edited)}`])
  })

  it('anything else is not a booking and asks nothing', async () => {
    expect(await resolveBookingKey('hello')).toBeNull()
    expect(await resolveBookingKey('')).toBeNull()
    expect(api.calls).toEqual([])
  })
})
