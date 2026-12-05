import crypto from 'node:crypto'
import { test, expect, type Page, type Locator } from '@playwright/test'
import { PORTAL, signInWithPassword, expectSignedInto, watch } from './support/session'
import { apiAs, phDay, PLACES, type Api } from './support/api'

/**
 * Upload Document pop-up opened from a drop-off / pickup's "Proof missing" box
 * (docs/testing/8338 Test Cases.xlsx, PRF-…).
 *
 * Bug fixed 2026-12-02: the pop-up reset itself on every re-render of the page
 * behind it (Booking Management passes initialBooking as a new object each
 * render), so a live update put the type back to the preset and wiped the files
 * chosen while it was open.
 *
 * Setup (API, plus the approval and assignment screens): a booking the driver
 * started, whose pickup and drop-off the office then completed for the driver
 * with no photo, so both show "Proof missing".
 */
test.describe.configure({ mode: 'serial' })

const CLIENT = 'client010'
const GM = 'gm001'
// Its own Operations account: 10 sign-ins per account per 15 minutes across the whole run.
const OPS = 'ops005'
const FLEET = 'fleet001'
const ADMIN = 'admin001'

let ref = ''
let bookingId = ''
let driverTag = ''
let truckId = ''
let tripId = ''
let tripStopId = ''

async function openBooking(page: Page, portal: string) {
  await page.goto(`${portal}/booking-management?booking=${encodeURIComponent(ref)}`)
  await expect(page.getByText(ref).first()).toBeVisible({ timeout: 30_000 })
}

async function statusOf(api: Api) {
  const b = await api.get(`booking/${bookingId}`)
  return (b.booking ?? b).status as string
}

/** The Document Type box: a native <select> below 768 px, the shadcn Select above. */
async function pickDocType(page: Page, dialog: Locator, label: string) {
  const native = dialog.locator('select#doc-type')
  if (await native.count()) {
    await native.selectOption({ label })
    return
  }
  await dialog.locator('#doc-type').click()
  await page.getByRole('option', { name: label, exact: true }).click()
}

async function expectDocType(dialog: Locator, label: string, value: string) {
  const native = dialog.locator('select#doc-type')
  if (await native.count()) await expect(native).toHaveValue(value)
  else await expect(dialog.locator('#doc-type')).toHaveText(new RegExp(label))
}

test.beforeAll(async () => {
  const client = await apiAs(CLIENT)
  const docs = await client.upload('uploads/booking-documents', 'documents', 'delivery-receipt.pdf', 'application/pdf')
  const created = await client.post('booking', {
    idempotency_key: crypto.randomUUID(),
    origin: PLACES.pickup.address,
    origin_latitude: PLACES.pickup.latitude,
    origin_longitude: PLACES.pickup.longitude,
    schedule_date: phDay(1),
    call_time: '09:00',
    transaction_documents: docs.urls,
    destinations: [{ sequence_order: 1, ...PLACES.dropoff }],
    cargo_items: [{ commodity_text: 'Bottled water', product_text: '500 ml x 24 per case', quantity: 20, weight_kg: 240, dropoff_sequence_order: 1 }],
  })
  const b = created.booking ?? created
  bookingId = b.booking_id
  ref = b.reference_number
  expect(bookingId, 'booking created').toBeTruthy()
  await client.dispose()
})

// Hand the vehicle back in service, as the booking journey does. A run that
// stopped before the delivery started cancels its booking instead, so it does
// not keep a vehicle and driver reserved for the next run.
test.afterAll(async () => {
  if (bookingId && !tripStopId) {
    const admin = await apiAs(ADMIN)
    const st = await statusOf(admin)
    if (['pending', 'approved', 'assigned'].includes(st)) {
      // A decision carries the version the caller saw (409 without it on a pending booking).
      const now = await admin.get(`booking/${bookingId}`)
      const expected_version = (now.booking ?? now).review_version
      const r = await admin.tryCall('PATCH', `booking/${bookingId}/status`, { status: 'cancelled', rejection_reason: 'Automated test stopped early (proof upload spec).', expected_version })
      console.log(`[proof-upload] cancelled the unfinished booking: ${r.status}`)
    }
    await admin.dispose()
  }
  if (bookingId && tripStopId) {
    const ops = await apiAs(OPS)
    const back = await ops.tryCall('POST', `admin/assignments/${bookingId}/office/fleet-return`, { reason: 'Automated test: vehicle back at the yard.' })
    console.log(`[proof-upload] office fleet return: ${back.status}`)
    await ops.dispose()
  }
  if (!truckId) return
  const fleet = await apiAs(FLEET)
  const truck = await fleet.get(`admin/trucks/${truckId}`)
  const t = truck.truck ?? truck
  const current = Number(t.current_odometer_km ?? t.odometer_km ?? t.current_odometer ?? 0)
  const photo = await fleet.upload('admin/upload/fleet-photo', 'image', 'proof.jpg', 'image/jpeg')
  await fleet.tryCall('POST', `admin/trucks/${truckId}/odometer`, { reading_km: Math.round(current) + 15, photo_url: photo.url })
  const items = Object.fromEntries(['battery', 'lights', 'oil', 'water', 'brakes', 'air', 'gas', 'engine', 'tires', 'self'].map((k) => [k, true]))
  await fleet.tryCall('POST', `admin/trucks/${truckId}/inspections`, { items, notes: 'Automated test: vehicle back in the yard.' })
  await fleet.dispose()
})

test('Setup: General Manager approves', async ({ page }) => {
  await signInWithPassword(page, GM)
  await expectSignedInto(page, PORTAL.gm)
  await openBooking(page, PORTAL.gm)
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  const remarks = page.locator('[aria-labelledby="remarks-modal-title"]')
  await remarks.getByRole('textbox').fill('Automated test: proof upload pop-up.')
  await remarks.getByRole('button', { name: 'Approve', exact: true }).click()
  const ops = await apiAs(OPS)
  await expect.poll(() => statusOf(ops)).toBe('approved')
  await ops.dispose()
})

test('Setup: Operations assigns a vehicle and a driver', async ({ page }) => {
  await signInWithPassword(page, OPS)
  await expectSignedInto(page, PORTAL.ops)
  await openBooking(page, PORTAL.ops)
  await page.getByRole('button', { name: 'Choose vehicle and driver' }).click()
  const picker = page.getByRole('dialog').filter({ hasText: 'Choose vehicle and driver' })
  await picker.locator('button[aria-pressed]:not([disabled])').first().click()
  const driverButton = picker.getByRole('button', { name: 'Driver', exact: true })
  if (await driverButton.getByText('Select driver').isVisible()) {
    await driverButton.click()
    await page.locator('[role="option"]:not([aria-disabled="true"]):not([data-disabled="true"])')
      .filter({ hasNotText: /^(No driver|No second driver|Select driver)$/ })
      .first()
      .click()
  }
  await picker.getByRole('button', { name: 'Assign', exact: true }).click()
  await page.getByRole('button', { name: 'Yes', exact: true }).click()
  // One session per account: an API sign-in as the Operations account ends the browser's, so
  // only after the screen work is done.
  const ops = await apiAs(OPS)
  await expect.poll(() => statusOf(ops), { timeout: 30_000 }).toBe('assigned')

  const assignment = JSON.stringify(await ops.get(`admin/assignments/${bookingId}`))
  driverTag = assignment.match(/8338logisticsservice\+seed\.((?:driver|vendor)\d{3})@gmail\.com/)?.[1] ?? ''
  truckId = assignment.match(/"truck_id":"([0-9a-f-]{36})"/)?.[1] ?? ''
  expect(driverTag, `a seeded driver was assigned (${assignment.slice(0, 600)})`).toMatch(/^driver\d{3}$/)
  await ops.dispose()
})

test('Setup: driver starts; the office completes pickup and drop-off with no photo', async () => {
  const driver = await apiAs(driverTag)
  await driver.post(`driver/bookings/${bookingId}/start`, { early_start: true })
  const trips = await driver.get(`driver/bookings/${bookingId}/trips`)
  const trip = (Array.isArray(trips) ? trips : (trips.trips ?? []))[0]
  tripId = trip.trip_id
  tripStopId = (trip.booking_trip_stops ?? trip.stops ?? [])[0]?.trip_stop_id
  expect(tripStopId, 'the trip has its drop-off').toBeTruthy()
  await driver.dispose()

  const ops = await apiAs(OPS)
  await expect.poll(() => statusOf(ops), { timeout: 30_000 }).toBe('in_transit')
  const office = `admin/assignments/${bookingId}/office`
  await ops.post(`${office}/trips/${tripId}/pickup`, { reason: "Automated test: the driver's phone is dead." })
  await ops.post(`${office}/trip-stops/${tripStopId}/delivered`, { reason: "Automated test: the driver's phone is dead." })
  await ops.dispose()
})

test('PRF-001 Switching the type in a proof upload survives a live update of the booking', async ({ page }) => {
  const problems = watch(page)
  await signInWithPassword(page, OPS)
  await expectSignedInto(page, PORTAL.ops)
  await openBooking(page, PORTAL.ops)

  // Both were completed by the office with no photo.
  await expect(page.getByText('Proof missing').first()).toBeVisible()
  await page.getByRole('button', { name: 'Upload Proof of Pickup' }).click()

  const dialog = page.getByRole('dialog').filter({ hasText: 'Upload Document' })
  await expect(dialog).toBeVisible()
  await expectDocType(dialog, 'Proof of Pickup', 'proof_of_pickup')

  // The user's change: the pickup's button, but a Proof of Delivery, plus a file.
  await pickDocType(page, dialog, 'Proof of Delivery')
  await expectDocType(dialog, 'Proof of Delivery', 'proof_of_delivery')
  await dialog.locator('input[type="file"]').setInputFiles('e2e/fixtures/delivery-receipt.pdf')
  await expect(dialog.getByText('delivery-receipt.pdf')).toBeVisible()

  // A live update re-renders the page behind the pop-up: the driver's app
  // reports the truck back at the yard (live:bookings; the booking becomes
  // Delivered), and the page re-reads the booking. An office account can't do
  // this here: the open booking is locked to the Operations account while the pop-up is open.
  const reread = page.waitForResponse((r) =>
    r.request().method() === 'GET' && r.url().includes(bookingId) && r.ok(), { timeout: 30_000 })
  const driver = await apiAs(driverTag)
  await driver.patch(`driver/bookings/${bookingId}/fleet-return`, { latitude: PLACES.pickup.latitude, longitude: PLACES.pickup.longitude, accuracy_m: 5 })
  await driver.dispose()
  await reread
  // Let React apply what came back.
  await page.waitForTimeout(1_000)

  // Before the fix both went back: the type to Proof of Pickup, the file gone.
  await expect(dialog).toBeVisible()
  await expectDocType(dialog, 'Proof of Delivery', 'proof_of_delivery')
  await expect(dialog.getByText('delivery-receipt.pdf')).toBeVisible()

  // Closing and opening again starts fresh, from the button's preset.
  // A file was added, so closing asks first.
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(dialog).toBeHidden()
  await page.getByRole('button', { name: 'Upload Proof of Pickup' }).click()
  await expectDocType(dialog, 'Proof of Pickup', 'proof_of_pickup')
  await expect(dialog.getByText('delivery-receipt.pdf')).toHaveCount(0)

  expect(problems.serverErrors).toEqual([])
  expect(problems.pageErrors).toEqual([])
})

test('PRF-002 An uploaded Proof of Delivery shows on the drop-off with who uploaded it', async ({ page }) => {
  const problems = watch(page)
  await signInWithPassword(page, OPS)
  await expectSignedInto(page, PORTAL.ops)
  await openBooking(page, PORTAL.ops)

  // Pickup and drop-off both owe proof.
  await expect(page.getByText('Proof missing')).toHaveCount(2)
  await page.getByRole('button', { name: 'Upload Proof of Delivery' }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: 'Upload Document' })
  await expectDocType(dialog, 'Proof of Delivery', 'proof_of_delivery')
  await dialog.locator('input[type="file"]').setInputFiles('e2e/fixtures/proof.jpg')
  // Not delivery-receipt.pdf: the client attached that name to this booking, and
  // one booking never holds two files of the same name (409).
  await dialog.getByRole('button', { name: 'Upload', exact: true }).click()
  // A proof goes to the client at once, so it asks first, naming the booking.
  await expect(page.getByText(`Upload Proof of Delivery for ${ref}?`)).toBeVisible()
  await page.getByRole('button', { name: 'Yes, Upload' }).click()
  await expect(dialog).toBeHidden({ timeout: 30_000 })

  // The drop-off now lists the file with who uploaded it; only the pickup still owes proof.
  const row = page.getByRole('button', { name: /Proof of Delivery.*Uploaded by .+ \(Operations Manager\)/ })
  await expect(row).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Proof missing')).toHaveCount(1)
  await expect(page.getByText('a Proof of Delivery is on file')).toHaveCount(0)

  // It opens in the file viewer, not a new tab.
  await row.click()
  await expect(page.getByText('proof.jpg').first()).toBeVisible()
  expect(page.context().pages()).toHaveLength(1)

  expect(problems.serverErrors).toEqual([])
  expect(problems.pageErrors).toEqual([])
})
