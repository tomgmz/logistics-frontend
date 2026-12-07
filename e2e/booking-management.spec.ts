import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'
import { apiAs, phDay, PLACES, type Api } from './support/api'

/**
 * Booking Management rules: the approval gate and the assignment / pause /
 * replacement refusals (docs/testing/8338 Test Cases.xlsx, GM-0xx and OPS-0xx).
 *
 * Every check goes through the API the screens use, so each rule is tested on
 * the server, where it is enforced; the screens' happy paths are covered by
 * booking-journey.spec.ts. Fresh bookings are made for the approval checks;
 * the assignment and pause checks use seeded bookings (seed-scenarios.mjs
 * --e2e) and only ever expect a refusal, so they change nothing.
 */
test.describe.configure({ mode: 'serial' })

// One session per account; 10 sign-ins per account per 15 minutes, so these
// are accounts the other specs don't use (or use once).
const CLIENT = 'client010'
const GM = 'gm001'
const ADMIN = 'admin005'
const OPS = 'ops008'
const FLEET = 'fleet002'

const sessions = new Map<string, Promise<Api>>()
function session(tag: string): Promise<Api> {
  let s = sessions.get(tag)
  if (!s) { s = apiAs(tag); sessions.set(tag, s) }
  return s
}
test.afterAll(async () => {
  for (const s of sessions.values()) await (await s).dispose()
  sessions.clear()
})

const manifest = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', '..', 'logistics-backend', 'scripts', 'seed-scenarios.manifest.e2e.json'), 'utf8',
)) as { scenarios: { ref: string; label: string }[] }

function seededRef(label: string): string {
  const s = manifest.scenarios.find((x) => x.label === label)
  if (!s) throw new Error(`No seeded scenario "${label}". Run: npx tsx scripts/seed-scenarios.mjs --e2e`)
  return s.ref
}

interface BookingRow { booking_id: string; reference_number: string; status: string; review_version?: number }

/** A booking as staff see it, by reference. */
async function byRef(ref: string): Promise<BookingRow> {
  const ops = await session(OPS)
  const rows = await ops.get<BookingRow[] | { data?: BookingRow[] }>(`booking?page=1&limit=5&search=${encodeURIComponent(ref)}`)
  const row = (Array.isArray(rows) ? rows : rows.data ?? []).find((b) => b.reference_number === ref)
  if (!row) throw new Error(`${ref} is not in the staff booking list`)
  return row
}

interface Booking { booking_id: string; reference_number: string; status: string; review_version: number }

async function booking(id: string): Promise<Booking> {
  const gm = await session(GM)
  const b = await gm.get<Booking | { booking: Booking }>(`booking/${id}`)
  return 'booking' in b ? b.booking : b
}

/** A new pending booking for tomorrow, made the way the booking form makes it. */
async function newPendingBooking(): Promise<Booking> {
  const client = await session(CLIENT)
  const docs = await client.upload('uploads/booking-documents', 'documents', 'delivery-receipt.pdf', 'application/pdf')
  const created = await client.post<Booking | { booking: Booking }>('booking', {
    idempotency_key: crypto.randomUUID(),
    origin: PLACES.pickup.address,
    origin_latitude: PLACES.pickup.latitude,
    origin_longitude: PLACES.pickup.longitude,
    schedule_date: phDay(1),
    call_time: '09:00',
    transaction_documents: docs.urls,
    destinations: [{ sequence_order: 1, ...PLACES.dropoff }],
    cargo_items: [{ commodity_text: 'Canned goods', product_text: '24 cans per case', quantity: 20, weight_kg: 240, dropoff_sequence_order: 1 }],
  })
  const b = 'booking' in created ? created.booking : created
  expect(b.status).toBe('pending')
  return booking(b.booking_id)
}

interface Crew { driver_id: string | null; truck_id: string | null; second_driver_id?: string | null; helper_name?: string | null }

/** The crew on a booking now (the delivery row). */
async function crewOf(bookingId: string): Promise<Crew> {
  const ops = await session(OPS)
  const a = await ops.get<Crew | { delivery?: Crew }>(`admin/assignments/${bookingId}`)
  const text = JSON.stringify(a)
  const pick = (k: string) => text.match(new RegExp(`"${k}":"([0-9a-f-]{36})"`))?.[1] ?? null
  return { driver_id: pick('driver_id'), truck_id: pick('truck_id'), second_driver_id: pick('second_driver_id') }
}

let pendingA: Booking

test.beforeAll(async () => {
  pendingA = await newPendingBooking()
})

// ── Approval gate ────────────────────────────────────────────────────────────

test('GM-003 approving without remarks is refused', async () => {
  const gm = await session(GM)
  const r = await gm.tryCall('PATCH', `booking/${pendingA.booking_id}/gm-review`, { gm_status: 'approved', expected_version: pendingA.review_version })
  expect(r.status).toBe(400)
  expect(JSON.stringify(r.body)).toContain('Remarks are required to approve a booking')
  expect((await booking(pendingA.booking_id)).status).toBe('pending')
})

test('GM-004 rejecting without remarks is refused', async () => {
  const gm = await session(GM)
  const r = await gm.tryCall('PATCH', `booking/${pendingA.booking_id}/gm-review`, { gm_status: 'rejected', rejection_reason: '   ', expected_version: pendingA.review_version })
  expect(r.status).toBe(400)
  expect(JSON.stringify(r.body)).toContain('Remarks explaining the rejection are required')
})

test('GM-008 a decision from an out-of-date page (no version) is refused', async () => {
  const gm = await session(GM)
  const r = await gm.tryCall('PATCH', `booking/${pendingA.booking_id}/gm-review`, { gm_status: 'approved', approval_remarks: 'Looks fine (automated test).' })
  expect(r.status).toBe(409)
  expect(r.body.message).toBe('This page is out of date. Reload the booking, then decide again.')
  expect((await booking(pendingA.booking_id)).status).toBe('pending')
})

test('GM-011 an Operations Manager cannot approve bookings', async () => {
  const ops = await session(OPS)
  const r = await ops.tryCall('PATCH', `booking/${pendingA.booking_id}/gm-review`, { gm_status: 'approved', approval_remarks: 'Not mine to approve.', expected_version: pendingA.review_version })
  expect(r.status).toBe(403)
  expect(r.body.message).toBe('Only the General Manager can approve bookings')
})

test('OPS-003 a pending (unapproved) booking cannot be assigned', async () => {
  const ops = await session(OPS)
  const seeded = await byRef(seededRef('Assigned'))
  const crew = await crewOf(seeded.booking_id)
  expect(crew.driver_id && crew.truck_id, 'the seeded assigned booking has a crew').toBeTruthy()
  const r = await ops.tryCall('POST', `admin/assignments/${pendingA.booking_id}`, { driver_id: crew.driver_id, truck_id: crew.truck_id })
  expect(r.status, JSON.stringify(r.body)).toBeGreaterThanOrEqual(400)
  expect(r.status).toBeLessThan(500)
  expect(r.body.message).toMatch(/pending|approved/i)
  expect((await booking(pendingA.booking_id)).status).toBe('pending')
})

test('GM-005 two reviewers on one booking: the second decision is refused', async () => {
  const opened = await booking(pendingA.booking_id)   // both screens opened this version
  const gm = await session(GM)
  await gm.patch(`booking/${pendingA.booking_id}/gm-review`, {
    gm_status: 'approved', approval_remarks: 'Documents complete (automated test).', expected_version: opened.review_version,
  })
  const admin = await session(ADMIN)
  const r = await admin.tryCall('PATCH', `booking/${pendingA.booking_id}/status`, {
    status: 'cancelled', rejection_reason: 'Rejected from a screen opened before the approval.', rejection_fields: ['cargo'], expected_version: opened.review_version,
  })
  expect(r.status).toBe(409)
  expect(r.body.message).toBe('This booking was already approved or rejected by someone else. Showing it as it is now.')
  expect((await booking(pendingA.booking_id)).status).toBe('approved')
})

test('GM-002 the General Manager rejects a booking with remarks', async () => {
  const b = await newPendingBooking()
  const gm = await session(GM)
  await gm.patch(`booking/${b.booking_id}/gm-review`, {
    gm_status: 'rejected', rejection_reason: 'The delivery receipt is not signed (automated test).', rejection_fields: ['documents'], expected_version: b.review_version,
  })
  // Rejected reads as cancelled with the General Manager's remarks; the client can edit and resubmit.
  const after = await booking(b.booking_id)
  expect(['cancelled', 'rejected']).toContain(after.status)
  const client = await session(CLIENT)
  const mine = JSON.stringify(await client.get(`booking/${b.booking_id}`))
  expect(mine).toContain('The delivery receipt is not signed (automated test).')
})

// ── Assignment rules (refusals only: nothing changes) ────────────────────────

test('OPS-004 vendor-supplied without a plate is refused', async () => {
  const ops = await session(OPS)
  const b = await byRef(seededRef('Approved, waiting for a vehicle'))
  const r = await ops.tryCall('POST', `admin/assignments/${b.booking_id}`, {
    is_vendor_supplied: true, vendor_driver_user_id: crypto.randomUUID(), vendor_vehicle_type: 'Closed van',
  })
  expect(r.status).toBe(400)
  expect(JSON.stringify(r.body)).toMatch(/plate/i)
})

test('OPS-005 vendor-supplied without choosing the vendor driver is refused', async () => {
  const ops = await session(OPS)
  const b = await byRef(seededRef('Approved, waiting for a vehicle'))
  const r = await ops.tryCall('POST', `admin/assignments/${b.booking_id}`, {
    is_vendor_supplied: true, vendor_vehicle_plate: 'NAB 1234', vendor_vehicle_type: 'Closed van',
  })
  expect(r.status).toBe(400)
  expect(JSON.stringify(r.body)).toContain('Choose the vendor driver')
})

test('OPS-008 a second driver on a short route is refused', async () => {
  const ops = await session(OPS)
  const b = await byRef(seededRef('Approved, waiting for a vehicle'))
  const route = await ops.get<{ requires_second_driver: boolean | null; distance_km: number | null }>(`admin/assignments/${b.booking_id}/route-distance`)
  test.skip(route.requires_second_driver !== false, `route distance unknown on this setup (${JSON.stringify(route)}): the rule is not enforced without it`)
  const r = await ops.tryCall('POST', `admin/assignments/${b.booking_id}`, {
    driver_id: crypto.randomUUID(), truck_id: crypto.randomUUID(), second_driver_id: crypto.randomUUID(),
  })
  expect(r.status).toBe(409)
  expect(r.body.message).toMatch(/A second driver is only for routes over \d+ km — add a helper instead\./)
})

test('OPS-007 a long route without a second driver is refused', async () => {
  const ops = await session(OPS)
  const b = await byRef(seededRef('Assigned, long route with a second driver'))
  const route = await ops.get<{ requires_second_driver: boolean | null }>(`admin/assignments/${b.booking_id}/route-distance`)
  test.skip(route.requires_second_driver !== true, `route distance unknown on this setup (${JSON.stringify(route)}): the rule is not enforced without it`)
  const crew = await crewOf(b.booking_id)
  const r = await ops.tryCall('POST', `admin/assignments/${b.booking_id}`, {
    driver_id: crew.driver_id, truck_id: crew.truck_id, second_driver_id: null, change_reason: 'Automated test: should be refused.',
  })
  expect(r.status).toBe(409)
  expect(r.body.message).toMatch(/A route over \d+ km needs a second driver\./)
})

test('OPS-009 the second driver cannot be the main driver', async () => {
  const ops = await session(OPS)
  const b = await byRef(seededRef('Assigned, long route with a second driver'))
  const crew = await crewOf(b.booking_id)
  const r = await ops.tryCall('POST', `admin/assignments/${b.booking_id}`, {
    driver_id: crew.driver_id, truck_id: crew.truck_id, second_driver_id: crew.driver_id, change_reason: 'Automated test: should be refused.',
  })
  expect(r.status).toBeGreaterThanOrEqual(400)
  expect(r.body.message).toMatch(/The second driver must be a different person from the main driver|second driver/)
})

test('OPS-016 a driver already on another booking is refused', async () => {
  const ops = await session(OPS)
  const busy = await crewOf((await byRef(seededRef('Assigned'))).booking_id)
  const target = await byRef(seededRef('Approved, waiting for a vehicle'))
  const free = await crewOf((await byRef(seededRef('Assigned, with a helper'))).booking_id)
  const r = await ops.tryCall('POST', `admin/assignments/${target.booking_id}`, { driver_id: busy.driver_id, truck_id: free.truck_id })
  expect(r.status, JSON.stringify(r.body)).toBe(409)
  expect(r.body.message).toMatch(/driver|reserved|booking/i)
  expect((await byRef(seededRef('Approved, waiting for a vehicle'))).status).toBe('approved')
})

test('OPS-020 the crew cannot be changed once the driver has started', async () => {
  const ops = await session(OPS)
  const b = await byRef(seededRef('In transit, loaded, en route'))
  const crew = await crewOf(b.booking_id)
  const r = await ops.tryCall('POST', `admin/assignments/${b.booking_id}`, {
    driver_id: crew.driver_id, truck_id: crew.truck_id, change_reason: 'Automated test: should be refused.',
  })
  expect(r.status).toBe(409)
  expect(r.body.message).toBe('Cannot change the driver or vehicle: the driver has already started this delivery.')
})

// ── Pause, continuation, replacement (refusals only) ─────────────────────────

test('OPS-032 a delivery that is not in transit cannot be paused', async () => {
  const ops = await session(OPS)
  const b = await byRef(seededRef('Assigned, driver call the night before'))
  const r = await ops.tryCall('PATCH', `admin/assignments/${b.booking_id}/pause`, { reason: 'other', note: 'Automated test: should be refused.' })
  expect(r.status).toBeGreaterThanOrEqual(400)
  expect(r.body.message).toBe('Cannot pause a delivery that is not in transit')
})

test('OPS-034 a Fleet Manager cannot pause a delivery', async () => {
  const fleet = await session(FLEET)
  const b = await byRef(seededRef('In transit, delayed 40 min'))
  const r = await fleet.tryCall('PATCH', `admin/assignments/${b.booking_id}/pause`, { reason: 'other', note: 'Automated test: should be refused.' })
  expect(r.status).toBe(403)
})

test('OPS-033 a continuation date in the past is refused', async () => {
  const ops = await session(OPS)
  const b = await byRef(seededRef('In transit, paused, date to be confirmed'))
  const r = await ops.tryCall('PATCH', `admin/assignments/${b.booking_id}/pause/continuation`, { date: phDay(-1), call_time: '08:00' })
  expect(r.status).toBeGreaterThanOrEqual(400)
  expect(r.body.message).toBe('Cannot set a continuation date in the past')
})

test('OPS-038 replacing the crew without a reason is refused', async () => {
  const ops = await session(OPS)
  const b = await byRef(seededRef('In transit, paused, date to be confirmed'))
  const crew = await crewOf(b.booking_id)
  const r = await ops.tryCall('POST', `admin/assignments/${b.booking_id}/replace-crew`, { driver_id: crew.driver_id, truck_id: crew.truck_id, reason_note: '' })
  expect(r.status).toBe(400)
  expect(JSON.stringify(r.body)).toContain('Say why the driver or vehicle is being replaced')
})

test('OPS-040 replacing the crew with nothing changed is refused', async () => {
  const ops = await session(OPS)
  const b = await byRef(seededRef('In transit, paused, date to be confirmed'))
  const crew = await crewOf(b.booking_id)
  const r = await ops.tryCall('POST', `admin/assignments/${b.booking_id}/replace-crew`, {
    driver_id: crew.driver_id, truck_id: crew.truck_id, second_driver_id: crew.second_driver_id ?? null,
    reason_note: 'Automated test: nothing changed.',
  })
  expect(r.status).toBeGreaterThanOrEqual(400)
  expect(r.body.message).toBe('Change the driver, vehicle, second driver or helper first')
})

test('OPS-042 closing a breakdown without saying what happened is refused', async () => {
  const ops = await session(OPS)
  const b = await byRef(seededRef('In transit, breakdown, needs a decision'))
  const r = await ops.tryCall('PATCH', `admin/assignments/${b.booking_id}/breakdown/dismiss`, { note: '' })
  expect(r.status).toBe(400)
  expect(JSON.stringify(r.body)).toContain('Say what happened to the breakdown')
})
