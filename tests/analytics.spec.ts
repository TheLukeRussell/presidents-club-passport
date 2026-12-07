// PostHog: nothing before consent, the four events after it, and nothing in
// them that says who someone is, or what event a stamp was for. Nobody signs
// in, so nobody is identified. PostHog itself is faked (tests/fakes.ts), so
// nothing here reaches a real project.

import { expect, test, type Page } from '@playwright/test'
import { ANON, fakePostHog, fakeSupabase, POSTHOG, ROSTER } from './fakes.ts'

// config.js for the demo with PostHog on: no Supabase, so it's the sample data.
const demoWithPostHog = (page: Page) =>
  page.route('**/config.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.PASSPORT_CONFIG = { supabaseUrl: '', supabaseAnonKey: '', posthogKey: 'phc_test', posthogHost: '${POSTHOG}' }`,
    }),
  )
// posthog-js drops events from browsers that look like bots, and a test
// browser does twice over: its user agent says headless, and
// navigator.webdriver is set. Both are masked here so the tests see what a
// person's browser would; the app itself keeps the filter. The first test
// runs this way too, so "nothing sent" there really is down to consent.
test.use({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' })
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }))
})

const consentGiven = (page: Page) => page.addInitScript(() => window.localStorage.setItem('pcp-consent-v1', 'granted'))
const shown = (page: Page) => page.locator('.book__slot')

// Nothing about who: no rep's name, no email, no rep id in a URL. And
// nothing about which event a stamp was for.
const anonymous = (raw: string) => {
  expect(raw).not.toMatch(/hannah|kowalski|pat-rivera|pat\.rivera|jo-park|sam-lee|@example\.com/i)
  expect(raw).not.toMatch(/activity_title|"supplier"|Zebra|workshop/i)
}

test('nothing goes to PostHog until someone says yes', async ({ page }) => {
  await demoWithPostHog(page)
  const posthog = await fakePostHog(page)
  await page.goto('./#/passport/hannah-kowalski?page=3')
  await expect(page.getByRole('heading', { name: 'Help improve the passport?' })).toBeVisible()
  await shown(page).getByRole('button', { name: /^Supplier trainings, stamp 1,/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await page.waitForTimeout(1500)
  expect(posthog.requests).toEqual([])

  await page.getByRole('button', { name: 'No thanks' }).click()
  await expect(page.getByRole('button', { name: 'Analytics settings (off)' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Help improve the passport?' })).toHaveCount(0)
  await page.waitForTimeout(1500)
  expect(posthog.requests).toEqual([])
  // Nor did posthog-js leave anything in the browser.
  const stored = await page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith('ph_') || k.includes('posthog')))
  expect(stored).toEqual([])
})

test('with consent, the passport events go out and say nothing about who', async ({ page }) => {
  await demoWithPostHog(page)
  await consentGiven(page)
  const posthog = await fakePostHog(page)
  await page.goto('./#/passport/hannah-kowalski?page=3')
  await expect(page.getByRole('heading', { name: 'Help improve the passport?' })).toHaveCount(0)

  // passport_viewed, once, however many pages are turned.
  await expect.poll(() => posthog.named('passport_viewed').length, { timeout: 15_000 }).toBe(1)
  await page.getByRole('button', { name: 'Next page' }).click()
  await page.getByRole('button', { name: 'Previous page' }).click()

  // stamp_viewed.
  await shown(page).getByRole('button', { name: /^Supplier trainings, stamp 2,/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  // activity_clicked, from the checklist.
  await page.goto('./#/passport/hannah-kowalski?page=10')
  await shown(page).getByRole('button', { name: /^Hub training:/ }).click()

  await expect.poll(() => posthog.named('stamp_viewed').length, { timeout: 15_000 }).toBe(1)
  await expect.poll(() => posthog.named('activity_clicked').length, { timeout: 15_000 }).toBe(1)
  expect(posthog.named('passport_viewed')).toHaveLength(1)

  const [viewed] = posthog.named('passport_viewed')
  expect(viewed.properties).toMatchObject({ own_passport: true, opened_on_page: 3, app_mode: 'demo' })
  expect(String(viewed.properties.$current_url)).toContain('#/passport/:rep')
  expect(posthog.named('stamp_viewed')[0].properties).toMatchObject({ activity_type: 'in_person_training', stamp_number: 2, page: 3 })
  expect(posthog.named('activity_clicked')[0].properties).toMatchObject({ activity_type: 'hub_training', minimum: 2, from: 'checklist' })

  // Only the passport's own events: no pageviews, no autocapture, no replay.
  const names = new Set(posthog.events.map((e) => e.event))
  for (const name of names) expect(['passport_viewed', 'stamp_viewed', 'activity_clicked']).toContain(name)
  for (const e of posthog.events) anonymous(e.raw)
  expect(posthog.requests.some((r) => /flags|decide|recorder|surveys|array\//.test(r))).toBe(false)

  // Turning it off stops everything after, and leaves no PostHog id behind.
  await page.getByRole('button', { name: 'Analytics settings (on)' }).click()
  await expect(page.getByRole('heading', { name: 'Help improve the passport?' })).toBeFocused()
  await page.getByRole('button', { name: 'No thanks' }).click()
  await expect(page.getByRole('button', { name: 'Analytics settings (off)' })).toBeFocused()
  const stored = await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) => k.startsWith('ph_')))
  expect(stored).toEqual([])
  const before = posthog.events.length
  await page.goto('./#/passport/jordan-hale?page=3')
  await page.waitForTimeout(2500)
  expect(posthog.events.length).toBe(before)
})

test('the cookie question never covers the page controls', async ({ page }) => {
  await demoWithPostHog(page)
  await page.goto('./#/passport/hannah-kowalski?page=3')
  const banner = page.locator('.consent')
  await expect(banner).toBeVisible()
  const next = page.getByRole('button', { name: 'Next page' })
  await next.scrollIntoViewIfNeeded()
  const [b, n] = await Promise.all([banner.boundingBox(), next.boundingBox()])
  expect(n!.y + n!.height).toBeLessThanOrEqual(b!.y + 1)
  // A phone turns one page, a laptop a whole spread.
  await next.click()
  await expect(page).toHaveURL(/page=[45]$/)
})

test('answering the cookie question doesn’t move the page', async ({ page }) => {
  await demoWithPostHog(page)
  await page.goto('./#/standings')
  await expect(page.locator('.consent')).toBeVisible()
  const before = await page.evaluate(() => window.scrollY)
  await page.getByRole('button', { name: 'Allow analytics' }).click()
  await expect(page.getByRole('button', { name: 'Analytics settings (on)' })).toBeFocused()
  expect(await page.evaluate(() => window.scrollY)).toBe(before)
})

test('the growth target row on the checklist is tracked as its own activity', async ({ page }) => {
  await demoWithPostHog(page)
  await consentGiven(page)
  const posthog = await fakePostHog(page)
  await page.goto('./#/passport/hannah-kowalski?page=10')
  await shown(page).getByRole('button', { name: /^Supplier growth target:/ }).click()
  await expect.poll(() => posthog.named('activity_clicked').length, { timeout: 15_000 }).toBe(1)
  expect(posthog.named('activity_clicked')[0].properties).toMatchObject({ activity_type: 'growth_target', minimum: 1, from: 'checklist' })
})

// The demo sends passport_completed when a Record takes a sample rep to all
// six, the growth target included. Hannah's comes in met
// (src/data/demo-growth-targets.json), so Year-end results finishes her.
test('the demo sends passport_completed when a Record takes a sample rep to all six', async ({ page }) => {
  await demoWithPostHog(page)
  await consentGiven(page)
  const posthog = await fakePostHog(page)
  await page.goto('./#/passport/hannah-kowalski?page=2')
  await page.getByRole('button', { name: 'Demo', exact: true }).click()
  const record = (name: string) => page.getByRole('button', { name, exact: true })
  for (const name of ['Supplier training', 'Supplier fair', 'Hub course', 'Club Express']) {
    await record(name).click()
    await expect(record(name)).toHaveAttribute('aria-disabled', 'true')
  }
  // Nobody is done before the year-end results.
  expect(posthog.named('passport_completed')).toEqual([])
  await record('Year-end results').click()
  await expect.poll(() => posthog.named('passport_completed').length, { timeout: 15_000 }).toBeGreaterThan(0)
  for (const e of posthog.named('passport_completed')) {
    expect(e.properties).toMatchObject({ source: 'demo', activity_type: 'quota', app_mode: 'demo' })
  }
  for (const e of posthog.events) anonymous(e.raw)
})

test('the live passport is anonymous: no identify, no sign-in, and no rep in the address', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-07T15:00:00'))
  await consentGiven(page)
  await fakeSupabase(page, ROSTER, ANON, 'phc_test')
  const posthog = await fakePostHog(page)
  await page.goto('./#/passport/pat-rivera?page=3')
  await expect.poll(() => posthog.named('passport_viewed').length, { timeout: 15_000 }).toBe(1)
  await shown(page).getByRole('button', { name: /^Supplier trainings, stamp 1,/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect.poll(() => posthog.named('stamp_viewed').length, { timeout: 15_000 }).toBe(1)

  // Nobody is "their own passport" when nobody signs in.
  const [viewed] = posthog.named('passport_viewed')
  expect(viewed.properties).toMatchObject({ own_passport: null, opened_on_page: 3, app_mode: 'live' })
  expect(String(viewed.properties.$current_url)).toContain('#/passport/:rep')
  expect(posthog.named('$identify')).toEqual([])
  expect(posthog.named('signed_in')).toEqual([])
  // Every event comes from the same anonymous browser id.
  expect(new Set(posthog.events.map((e) => e.properties.distinct_id)).size).toBe(1)
  for (const e of posthog.events) anonymous(e.raw)

  // Opening another passport is just another view, from the same browser.
  await page.goto('./#/passport/jo-park')
  await expect.poll(() => posthog.named('passport_viewed').length, { timeout: 15_000 }).toBe(2)
  expect(posthog.named('passport_completed')).toEqual([])
})
