import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { PORTAL, signInWithPassword, expectSignedInto, watch } from './support/session'
import { apiAs, PLACES, type Api } from './support/api'

/**
 * What a driver's report does to Booking Management, Reports and the vehicle
 * (docs/testing/8338 Test Cases.xlsx, RPT-0xx; user 2026-12-06):
 *
 *   breakdown / accident, "can't continue"  → "<Kind> · needs decision" tag, the
 *                                             fleet vehicle goes Under Maintenance,
 *                                             Resolve waits until it is back in service
 *   any report the trip CAN continue from   → "Driver Reported" tag only
 *   health emergency / security, "No"       → "<Kind> · needs decision", no vehicle hold
 *   vendor vehicle, "can't continue"        → End Pause and Resolve wait for the vendor's
 *                                             confirmation; the plate can't take another booking
 *
 * Every scenario uses its own seeded in-transit booking (seed-scenarios.mjs --e2e),
 * found by its label in the seed manifest. The driver's side goes through the
 * driver API (the app is not a website); the office's side through the screens.
 */
test.describe.configure({ mode: 'serial' })

// One session per account and 10 sign-ins per account per 15 minutes: the
// screens and the API use different accounts, and each API account signs in
// once per run.
const OPS = 'ops004'              // on the page
const ADMIN = 'admin004'          // on the page
const OPS_API = 'ops003'          // full access
const ADMIN_API = 'admin003'      // full access
const OPS_READ_ONLY = 'ops002'    // Read Only everywhere (seed)
const FLEET = 'fleet001'

const sessions = new Map<string, Promise<Api>>()
/** The API signed in as a seeded account, once per run. */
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
)) as { scenarios: { ref: string; label: string; driver: string | null }[] }

/** A seeded booking by its scenario label: its reference and its driver's seed tag. */
function scenario(label: string) {
  const s = manifest.scenarios.find((x) => x.label === label)
  if (!s) throw new Error(`No seeded scenario "${label}". Run: npx tsx scripts/seed-scenarios.mjs --e2e`)
  const tag = s.driver?.match(/seed\.((?:driver|vendor)\d{3})@/)?.[1] ?? ''
  return { ref: s.ref, driver: tag }
}

/** The fields of a staff booking-list row these tests read. */
interface BookingRow {
  booking_id: string
  reference_number: string
  breakdown_reported_at?: string | null
  breakdown_kind?: string | null
  paused_at?: string | null
  driver_report_open?: { count: number; incident_type: string | null } | null
  vendor_vehicle_hold?: { plate: string; message: string } | null
}

/** The staff list row for a booking (carries the report flags the tags are drawn from). */
async function bookingRow(api: Api, ref: string): Promise<BookingRow> {
  const rows = await api.get<BookingRow[] | { data?: BookingRow[] }>(`booking?page=1&limit=5&search=${encodeURIComponent(ref)}`)
  const row = (Array.isArray(rows) ? rows : rows.data ?? []).find((b) => b.reference_number === ref)
  if (!row) throw new Error(`${ref} is not in the staff booking list`)
  return row
}

async function fileReport(driverTag: string, bookingId: string, body: Record<string, unknown>) {
  const driver = await session(driverTag)
  const r = await driver.post('driver/reports', {
    booking_id: bookingId,
    latitude: PLACES.dropoff.latitude, longitude: PLACES.dropoff.longitude, accuracy_m: 8,
    ...body,
  })
  const report = r.report ?? r
  expect(report.report_id, 'report filed').toBeTruthy()
  return report
}

async function truck(api: Api, truckId: string) {
  const t = await api.get(`admin/trucks/${truckId}`)
  return t.truck ?? t
}

async function openBooking(page: Page, portal: string, ref: string) {
  await page.goto(`${portal}/booking-management?booking=${encodeURIComponent(ref)}`)
  await expect(page.getByText(ref).first()).toBeVisible({ timeout: 30_000 })
}

/** The flags land a moment after the report (fire-and-forget on the server). */
async function waitForFlag(api: Api, ref: string, check: (row: BookingRow) => boolean, what: string) {
  await expect.poll(async () => check(await bookingRow(api, ref)), { message: what, timeout: 20_000 }).toBe(true)
}

const ALL_OK = Object.fromEntries(['battery', 'lights', 'oil', 'water', 'brakes', 'air', 'gas', 'engine', 'tires', 'self'].map((k) => [k, true]))

/* ── Fleet vehicle, accident, "can't continue" ───────────────────────────── */

const accident = { ...scenario('In transit, loaded, en route'), bookingId: '', reportId: '', truckId: '' }

test('RPT-001 accident the trip cannot continue from: needs-decision tag and vehicle held', async ({ page }) => {
  const problems = watch(page)
  const ops = await session(OPS_API)
  accident.bookingId = (await bookingRow(ops, accident.ref)).booking_id

  const report = await fileReport(accident.driver, accident.bookingId, {
    source: 'detailed', incident_type: 'accident', sub_type: 'Collision',
    description: 'Rear-ended at a stoplight; bumper and tail light broken (automated test).',
    trip_can_continue: false,
  })
  accident.reportId = report.report_id
  accident.truckId = report.truck_id
  expect(accident.truckId, 'the report names the booking\'s fleet vehicle').toBeTruthy()

  await waitForFlag(ops, accident.ref, (b) => !!b.breakdown_reported_at && b.breakdown_kind === 'accident', 'booking flagged as an accident')
  const fleet = await session(FLEET)
  await expect.poll(async () => (await truck(fleet, accident.truckId)).status, { timeout: 20_000 }).toBe('under_maintenance')
  expect((await truck(fleet, accident.truckId)).maintenance_reason).toBe('accident')

  await signInWithPassword(page, OPS)
  await expectSignedInto(page, PORTAL.ops)
  await openBooking(page, PORTAL.ops, accident.ref)
  await expect(page.getByText('Accident · needs decision').first()).toBeVisible()
  await expect(page.getByText(/Driver reported an accident · the trip can.t continue/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pause for accident' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Truck is moving again' })).toBeVisible()
  expect(problems.serverErrors).toEqual([])
})

test('RPT-002 Resolve is refused while the vehicle is Under Maintenance', async ({ page }) => {
  const problems = watch(page)
  const admin = await session(ADMIN_API)
  const refused = await admin.tryCall('PATCH', `admin/driver-reports/${accident.reportId}/status`,
    { status: 'resolved', resolution_note: 'Trying to close before the vehicle is fixed.' })
  expect(refused.status).toBe(409)
  expect(refused.body.message).toMatch(/Cannot resolve this report: .* Under Maintenance/)

  const detail = await admin.get(`admin/driver-reports/${accident.reportId}`)
  const r = detail.report ?? detail
  expect(r.vehicle_clearance).toMatchObject({ blocked: true, kind: 'fleet' })

  await signInWithPassword(page, ADMIN)
  await expectSignedInto(page, PORTAL.admin)
  await page.goto(`${PORTAL.admin}/reports?report=${accident.reportId}`)
  await expect(page.getByText('Vehicle not cleared yet')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('link', { name: 'Open Vehicle Management' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Resolve', exact: true })).toBeDisabled()
  expect(problems.serverErrors).toEqual([])
  // Leave the page the way a person closes the tab, so the report's edit lock is released.
  await page.goto('about:blank')
})

test('RPT-003 a passed inspection puts the vehicle back and offers its reports; then Resolve works', async () => {
  const fleet = await session(FLEET)
  const inspection = await fleet.post(`admin/trucks/${accident.truckId}/inspections`,
    { items: ALL_OK, notes: 'Bumper replaced, lights work (automated test).' })
  const offered = (inspection.reports_to_resolve ?? []) as { report_id: string }[]
  expect(offered.map((x) => x.report_id), 'the inspection offers the held report').toContain(accident.reportId)
  expect((await truck(fleet, accident.truckId)).status).not.toBe('under_maintenance')

  const admin = await session(ADMIN_API)
  // Retried while another person's edit lock is still on the report (423; it lapses within 60 s).
  await expect.poll(async () => (await admin.tryCall('PATCH', `admin/driver-reports/${accident.reportId}/status`,
    { status: 'resolved', resolution_note: 'Vehicle inspected and returned to service.' })).status,
  { timeout: 75_000, intervals: [2_000, 5_000] }).toBe(200)
})

/* ── Breakdown the trip CAN continue from ────────────────────────────────── */

const minor = { ...scenario('In transit, delayed 40 min'), bookingId: '' }

test('RPT-004 a breakdown the trip can continue from shows only "Driver Reported"', async ({ page }) => {
  const problems = watch(page)
  const ops = await session(OPS_API)
  minor.bookingId = (await bookingRow(ops, minor.ref)).booking_id

  const report = await fileReport(minor.driver, minor.bookingId, {
    source: 'detailed', incident_type: 'vehicle_breakdown', sub_type: 'Flat tyre',
    description: 'Flat tyre changed on the spot (automated test).', trip_can_continue: true,
  })
  await waitForFlag(ops, minor.ref, (b) => (b.driver_report_open?.count ?? 0) >= 1, 'open driver report on the booking')
  const row = await bookingRow(ops, minor.ref)
  expect(row.breakdown_reported_at, 'no needs-decision flag').toBeFalsy()
  if (report.truck_id) {
    const fleet = await session(FLEET)
    expect((await truck(fleet, report.truck_id)).status, 'vehicle not held').not.toBe('under_maintenance')
  }

  await signInWithPassword(page, OPS)
  await expectSignedInto(page, PORTAL.ops)
  await openBooking(page, PORTAL.ops, minor.ref)
  await expect(page.getByText('Driver Reported', { exact: true }).first()).toBeVisible()
  await expect(page.getByText(/· needs decision/)).toHaveCount(0)
  expect(problems.serverErrors).toEqual([])
})

/* ── Health emergency, "No" ──────────────────────────────────────────────── */

const health = { ...scenario('In transit, late with no signal'), bookingId: '' }

test('RPT-005 OPS-041 health emergency: needs-decision tag, closed with "Trip is continuing"', async ({ page }) => {
  const problems = watch(page)
  const ops = await session(OPS_API)
  health.bookingId = (await bookingRow(ops, health.ref)).booking_id

  const report = await fileReport(health.driver, health.bookingId, {
    source: 'detailed', incident_type: 'health_emergency', sub_type: 'Dizziness',
    description: 'Driver feels dizzy and stopped at a gas station (automated test).', trip_can_continue: false,
  })
  await waitForFlag(ops, health.ref, (b) => b.breakdown_kind === 'health_emergency', 'booking flagged as a health emergency')
  if (report.truck_id) {
    const fleet = await session(FLEET)
    expect((await truck(fleet, report.truck_id)).status, 'a health emergency does not hold the vehicle').not.toBe('under_maintenance')
  }

  await signInWithPassword(page, OPS)
  await expectSignedInto(page, PORTAL.ops)
  await openBooking(page, PORTAL.ops, health.ref)
  await expect(page.getByText('Health Emergency · needs decision').first()).toBeVisible()
  await page.getByRole('button', { name: 'Trip is continuing' }).click()
  const dialog = page.locator('[aria-labelledby="remarks-modal-title"]')
  await expect(dialog.getByText('Trip is continuing?')).toBeVisible()
  await dialog.getByRole('textbox').fill('Driver rested and feels fine; continuing with the office\'s OK (automated test).')
  await dialog.getByRole('button', { name: 'Close health emergency' }).click()

  const admin = await session(ADMIN_API)
  await waitForFlag(admin, health.ref, (b) => !b.breakdown_reported_at, 'needs-decision flag cleared')
  const row = await bookingRow(admin, health.ref)
  expect(row.driver_report_open?.count, 'the report itself stays open').toBeGreaterThanOrEqual(1)
  await expect(page.getByText('Health Emergency · needs decision')).toHaveCount(0, { timeout: 20_000 })
  expect(problems.serverErrors).toEqual([])
})

/* ── Vendor vehicle, "can't continue" ────────────────────────────────────── */

const vendor = { ...scenario('In transit, vendor-supplied vehicle'), bookingId: '', reportId: '', plate: '' }

test('RPT-006 vendor vehicle breakdown: End Pause and Resolve wait for the vendor', async () => {
  const ops = await session(OPS_API)
  vendor.bookingId = (await bookingRow(ops, vendor.ref)).booking_id

  const report = await fileReport(vendor.driver, vendor.bookingId, {
    source: 'detailed', incident_type: 'vehicle_breakdown', sub_type: 'Engine',
    description: 'Engine overheated, steam from the hood (automated test).', trip_can_continue: false,
  })
  vendor.reportId = report.report_id
  vendor.plate = report.vendor_vehicle_plate
  expect(report.truck_id, 'a vendor vehicle has no fleet record').toBeFalsy()
  expect(vendor.plate, 'the report remembers the vendor plate').toBeTruthy()

  // Needs a decision, unless an earlier run left the delivery paused already (then nothing is left to decide).
  await waitForFlag(ops, vendor.ref, (b) => !!b.vendor_vehicle_hold && (!!b.breakdown_reported_at || !!b.paused_at),
    'vendor vehicle hold on the booking')

  if (!(await bookingRow(ops, vendor.ref)).paused_at) {
    await ops.patch(`admin/assignments/${vendor.bookingId}/pause`, { reason: 'vehicle_breakdown', note: 'Vendor truck overheated (automated test).' })
  }
  const endPause = await ops.tryCall('PATCH', `admin/assignments/${vendor.bookingId}/resume`, { note: 'Trying to continue.' })
  expect(endPause.status, `End Pause refused: ${endPause.body.message}`).toBeGreaterThanOrEqual(400)
  expect(endPause.body.message).toMatch(/not cleared/i)

  const admin = await session(ADMIN_API)
  const resolve = await admin.tryCall('PATCH', `admin/driver-reports/${vendor.reportId}/status`, { status: 'resolved', resolution_note: 'Too early.' })
  expect(resolve.status).toBe(409)
  expect(resolve.body.message).toMatch(/vendor/i)
})

test('RPT-007 the uncleared vendor plate cannot be assigned to another booking', async () => {
  const ops = await session(OPS_API)
  const other = await bookingRow(ops, scenario('Approved, for tomorrow (urgent to assign)').ref)
  const vendorUser = await session('vendor001')
  const me = await vendorUser.get('auth/me')
  const vendorUserId = JSON.stringify(me).match(/"user_id":"([0-9a-f-]{36})"/)?.[1]
  expect(vendorUserId, 'vendor001 user id').toBeTruthy()

  const res = await ops.tryCall('POST', `admin/assignments/${other.booking_id}`, {
    is_vendor_supplied: true, vendor_driver_user_id: vendorUserId,
    vendor_vehicle_plate: vendor.plate.toLowerCase().replace(/\s+/g, ''), vendor_vehicle_type: 'Closed Van',
  })
  expect(res.status).toBe(409)
  expect(res.body.message).toMatch(new RegExp(`has an open breakdown or accident report on ${vendor.ref}`))
})

test('RPT-008 ADM-051 recording the vendor\'s confirmation unlocks Resolve and End Pause', async ({ page }) => {
  const problems = watch(page)
  await signInWithPassword(page, ADMIN)
  await expectSignedInto(page, PORTAL.admin)
  await page.goto(`${PORTAL.admin}/reports?report=${vendor.reportId}`)
  await expect(page.getByText('Vehicle not cleared yet')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Resolve', exact: true })).toBeDisabled()

  await page.getByRole('button', { name: 'Vendor Confirmed Fixed' }).click()
  const dialog = page.locator('[aria-labelledby="remarks-modal-title"]')
  await expect(dialog.getByText('Vendor confirmed the vehicle is fixed?')).toBeVisible()
  await dialog.getByRole('textbox').fill('Vendor sent the repair shop receipt; radiator hose replaced (automated test).')
  await dialog.getByRole('button', { name: 'Record confirmation' }).click()

  await expect(page.getByText('Vehicle not cleared yet')).toHaveCount(0, { timeout: 20_000 })
  await expect(page.getByRole('button', { name: 'Resolve', exact: true })).toBeEnabled()

  const ops = await session(OPS_API)
  await ops.patch(`admin/assignments/${vendor.bookingId}/resume`, { note: 'Vendor truck fixed; continuing.' })

  await page.getByRole('button', { name: 'Resolve', exact: true }).click()
  await dialog.getByRole('textbox').fill('Vendor confirmed the fix; delivery continued (automated test).')
  await dialog.getByRole('button', { name: 'Resolve', exact: true }).click()
  const desk = await session(OPS_API)
  await expect.poll(async () => {
    const d = await desk.get(`admin/driver-reports/${vendor.reportId}`)
    return (d.report ?? d).status
  }, { timeout: 20_000 }).toBe('resolved')
  expect(problems.serverErrors).toEqual([])
})

/* ── A quick alert classified later ──────────────────────────────────────── */

test('RPT-009 a quick alert classified as an accident flags the booking and holds the vehicle', async () => {
  // The first of these deliveries no earlier run has flagged or paused yet.
  const ops = await session(OPS_API)
  let quick: { ref: string; driver: string } | null = null
  let bookingId = ''
  for (const label of ['In transit, at the warehouse loading', 'In transit, 1 of 3 delivered', 'In transit, second driver at the wheel',
    'In transit, run 1 done, run 2 on the road', 'In transit, drop-off confirmed by the office']) {
    const s = scenario(label)
    const row = await bookingRow(ops, s.ref)
    if (!row.breakdown_reported_at && !row.paused_at) { quick = s; bookingId = row.booking_id; break }
  }
  if (!quick) throw new Error('Every candidate booking is already flagged or paused: reseed with seed-scenarios.mjs --e2e')
  const report = await fileReport(quick.driver, bookingId, { source: 'quick' })
  expect(report.incident_type, 'sent without picking a type').toBeFalsy()
  const before = await bookingRow(ops, quick.ref)
  expect(before.breakdown_reported_at, 'an unclassified alert is not a breakdown yet').toBeFalsy()

  const admin = await session(ADMIN_API)
  await admin.patch(`admin/driver-reports/${report.report_id}/classify`, { incident_type: 'accident' })
  await waitForFlag(ops, quick.ref, (b) => b.breakdown_kind === 'accident', 'classified accident flags the booking')
  if (report.truck_id) {
    const fleet = await session(FLEET)
    await expect.poll(async () => (await truck(fleet, report.truck_id)).status, { timeout: 20_000 }).toBe('under_maintenance')
  }
})

/* ── Read Only ───────────────────────────────────────────────────────────── */

test('RPT-010 a Read Only Operations account cannot pause or close a needs-decision report', async () => {
  const seeded = scenario('In transit, breakdown, needs a decision')
  const ops = await session(OPS_API)
  const row = await bookingRow(ops, seeded.ref)
  expect(row.breakdown_reported_at, 'the seed flags this booking').toBeTruthy()

  const readOnly = await session(OPS_READ_ONLY)
  const dismiss = await readOnly.tryCall('PATCH', `admin/assignments/${row.booking_id}/breakdown/dismiss`, { note: 'Read Only trying to close it.' })
  expect(dismiss.status).toBe(403)
  const pause = await readOnly.tryCall('PATCH', `admin/assignments/${row.booking_id}/pause`, { reason: 'vehicle_breakdown', note: 'Read Only trying to pause.' })
  expect(pause.status).toBe(403)
  expect((await bookingRow(ops, seeded.ref)).breakdown_reported_at, 'still waiting for a decision').toBeTruthy()
})
