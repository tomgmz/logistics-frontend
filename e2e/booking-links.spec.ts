import { test, expect, type Page } from '@playwright/test'
import { PORTAL, signInWithPassword, expectSignedInto, watch } from './support/session'
import { apiAs } from './support/api'
import { maskId } from '../src/lib/masked-id'

/**
 * Booking links carry a masked code, never the number or the database id
 * (user 2026-12-06). Every page that reads `?booking=` is opened three ways:
 * with the code, with an older number link and with an older raw-id link. Each
 * must open the booking and leave only the code in the address. Links the
 * pages draw (dashboards, Document Management) must carry the code too.
 */
test.describe.configure({ mode: 'serial' })

const CLIENT = 'client010'
const STAFF = [
  { tag: 'admin001', portal: PORTAL.admin },
  { tag: 'gm001',    portal: PORTAL.gm },
  { tag: 'ops001',   portal: PORTAL.ops },
] as const

let ref = ''        // BK-YYYYMM-NNNNN
let bookingId = ''
let code = ''

const CODE = /^[A-Za-z0-9_-]{22}$/

test.beforeAll(async () => {
  const client = await apiAs(CLIENT)
  const list = await client.get('booking?limit=20')
  const rows = (Array.isArray(list) ? list : list.bookings ?? list.data ?? []) as { booking_id: string; reference_number: string }[]
  expect(rows.length, `${CLIENT} has a booking on the TEST database`).toBeGreaterThan(0)
  ref = rows[0].reference_number
  bookingId = rows[0].booking_id
  code = maskId('booking', bookingId)
  await client.dispose()
})

/** The three ways a link can name the booking. */
const keys = () => ({
  code,
  'older number link': ref.replace(/^BK-/, ''),
  'older raw-id link': bookingId,
})

/** The address must end up with the code, and nothing else naming the booking. */
async function expectCodeInAddress(page: Page, param = 'booking', mayClear = false) {
  // Transaction History drops ?booking= once the booking is open (a refresh
  // starts clean); there "gone" is as good as the code.
  await expect.poll(() => {
    const v = new URL(page.url()).searchParams.get(param)
    return mayClear && v === null ? code : v
  }, { timeout: 30_000 }).toBe(code)
  const url = page.url()
  expect(url).not.toContain(bookingId)
  expect(url).not.toContain(bookingId.replace(/-/g, ''))
  expect(url).not.toContain(ref.replace(/^BK-/, ''))
}

/**
 * Safari reports a request cut off by the next page.goto as "… due to access
 * control checks"; that is the test leaving the page, not a page error.
 */
function realErrors(errors: string[]) {
  return errors.filter((e) => !/due to access control checks/.test(e))
}

async function expectNoNotFound(page: Page) {
  await expect(page.getByText(/was not found|could not be opened/)).toHaveCount(0)
}

/** Every link on the page that names a booking carries a code. */
async function expectLinksMasked(page: Page) {
  const hrefs = await page.locator('a[href*="booking="], a[href*="resubmit="]').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''))
  for (const href of hrefs) {
    const v = new URL(href, 'http://x').searchParams.get('booking') ?? new URL(href, 'http://x').searchParams.get('resubmit') ?? ''
    expect(v, `link ${href}`).toMatch(CODE)
  }
  return hrefs.length
}

test('the code is random-looking, not the id or the number', () => {
  expect(code).toMatch(CODE)
  expect(code.toLowerCase()).not.toContain(bookingId.replace(/-/g, '').slice(0, 8))
  expect(code).not.toContain(ref.replace(/^BK-/, ''))
  console.log(`booking ${ref} (${bookingId}) → ?booking=${code}`)
})

for (const { tag, portal } of STAFF) {
  test(`${portal}: Booking Management opens by code, number and id`, async ({ page }) => {
    const problems = watch(page)
    await signInWithPassword(page, tag)
    await expectSignedInto(page, portal)
    for (const [how, key] of Object.entries(keys())) {
      await test.step(how, async () => {
        await page.goto(`${portal}/booking-management?booking=${encodeURIComponent(key)}`)
        await expect(page.getByText(ref).first()).toBeVisible({ timeout: 30_000 })
        await expectCodeInAddress(page)
        await expectNoNotFound(page)
        await expectLinksMasked(page)
      })
    }
    await test.step('dashboard links', async () => {
      await page.goto(portal)
      await page.waitForLoadState('networkidle')
      console.log(`${portal} dashboard: ${await expectLinksMasked(page)} booking links checked`)
    })
    expect(realErrors(problems.pageErrors), problems.pageErrors.join(' | ')).toEqual([])
    expect(problems.serverErrors).toEqual([])
  })
}

test('admin: Document Management, Transaction History, Transit Tracking and the dashboard', async ({ page }) => {
  const problems = watch(page)
  await signInWithPassword(page, 'admin001')
  await expectSignedInto(page, PORTAL.admin)

  for (const module of ['document-management', 'transaction-history', 'transit-tracking']) {
    for (const [how, key] of Object.entries(keys())) {
      await test.step(`${module}: ${how}`, async () => {
        await page.goto(`${PORTAL.admin}/${module}?booking=${encodeURIComponent(key)}`)
        await expectCodeInAddress(page, 'booking', module === 'transaction-history')
        // The test setup has no Google Maps key, so tracking pages draw no
        // list; there only the address and the absence of "not found" count.
        if (module !== 'transit-tracking' && module !== 'tracking') await expect(page.getByText(ref).first()).toBeVisible({ timeout: 30_000 })
        await expectNoNotFound(page)
        await expectLinksMasked(page)
      })
    }
  }

  await test.step('Document Management: a booking folder row opens with the code', async () => {
    await page.goto(`${PORTAL.admin}/document-management`)
    const search = page.getByRole('searchbox').or(page.getByPlaceholder(/search/i)).first()
    await search.fill(ref)
    await search.press('Enter')
    await expect.poll(() => new URL(page.url()).searchParams.get('booking'), { timeout: 30_000 }).toMatch(CODE)
    expect(page.url()).not.toContain(ref.replace(/^BK-/, ''))
    expect(page.url()).not.toContain(bookingId)
  })

  await test.step('dashboard links', async () => {
    await page.goto(PORTAL.admin)
    await page.waitForLoadState('networkidle')
    console.log(`admin dashboard: ${await expectLinksMasked(page)} booking links checked`)
  })
  expect(realErrors(problems.pageErrors), problems.pageErrors.join(' | ')).toEqual([])
  expect(problems.serverErrors).toEqual([])
})

test('ops + fleet: Transit Tracking opens by code', async ({ page }) => {
  for (const { tag, portal } of [{ tag: 'ops001', portal: PORTAL.ops }, { tag: 'fleet001', portal: PORTAL.fleet }]) {
    await page.context().clearCookies()
    await signInWithPassword(page, tag)
    await expectSignedInto(page, portal)
    await page.goto(`${portal}/transit-tracking?booking=${encodeURIComponent(ref.replace(/^BK-/, ''))}`)
    await expectCodeInAddress(page)
    await expectNoNotFound(page)
  }
})

test('client: history, tracking and dashboard', async ({ page }) => {
  const problems = watch(page)
  await signInWithPassword(page, CLIENT)
  await expectSignedInto(page, PORTAL.client)

  for (const module of ['history', 'tracking']) {
    for (const [how, key] of Object.entries(keys())) {
      await test.step(`${module}: ${how}`, async () => {
        await page.goto(`${PORTAL.client}/${module}?booking=${encodeURIComponent(key)}`)
        await expectCodeInAddress(page)
        // The test setup has no Google Maps key, so tracking pages draw no
        // list; there only the address and the absence of "not found" count.
        if (module !== 'transit-tracking' && module !== 'tracking') await expect(page.getByText(ref).first()).toBeVisible({ timeout: 30_000 })
        await expectNoNotFound(page)
        await expectLinksMasked(page)
      })
    }
  }

  await test.step('an edited code is "not found", not another booking', async () => {
    const edited = code.slice(0, 5) + (code[5] === 'A' ? 'B' : 'A') + code.slice(6)
    await page.goto(`${PORTAL.client}/history?booking=${edited}`)
    await expect(page.getByText(/That booking was not found/)).toBeVisible({ timeout: 30_000 })
  })

  await test.step('dashboard links', async () => {
    await page.goto(`${PORTAL.client}/dashboard`)
    await page.waitForLoadState('networkidle')
    console.log(`client dashboard: ${await expectLinksMasked(page)} booking links checked`)
  })
  expect(realErrors(problems.pageErrors), problems.pageErrors.join(' | ')).toEqual([])
  expect(problems.serverErrors).toEqual([])
})
