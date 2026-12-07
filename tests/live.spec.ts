// The live passport against Supabase. It's public: nobody signs in, and it
// reads one view, public.passport_counts, with counts and nothing else.
// These never touch a real Supabase project: config.js is swapped for one
// pointing at a made-up project, and every call to it is answered here. The
// demo's own tests (smoke.spec.ts) run with the real, blank config.js.

import { expect, test, type Page } from '@playwright/test'
import { fakeSupabase, ROSTER, SERVICE } from './fakes.ts'

// Early December of the program year: Club Express Fall has been, Spring
// hasn't, and the year-end results are still to come.
const TODAY = new Date('2026-12-07T15:00:00')
const MONTHS = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/

function watchSample(page: Page) {
  const sample: string[] = []
  page.on('request', (r) => r.url().includes('data/passport.json') && sample.push(r.url()))
  return sample
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(TODAY)
})

test('a visitor lands on the standings, with every rep ranked and nobody to sign in as', async ({ page }) => {
  const sample = watchSample(page)
  const calls = await fakeSupabase(page, ROSTER)
  await page.goto('./')
  await expect(page).toHaveURL(/#\/standings$/)
  await expect(page.getByRole('heading', { name: 'Standings', exact: true })).toBeVisible()
  const board = page.getByRole('region', { name: 'Scoreboard' })
  for (const name of ['Jo Park', 'Pat Rivera', 'Sam Lee']) await expect(board.getByRole('link', { name }).first()).toBeVisible()

  // Nobody is "You", and there's no sign-in, sign-out or demo.
  await expect(page.locator('.tag--you')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /sign (in|out)/i })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Demo', exact: true })).toHaveCount(0)

  // The team filter works on the live board too.
  await page.locator('label[for="team-posb"]').click()
  await expect(page).toHaveURL(/team=posb/)
  await expect(board.getByRole('link', { name: 'Pat Rivera' }).first()).toBeVisible()
  await expect(board.getByRole('link', { name: 'Sam Lee' })).toHaveCount(0)

  // One read of the counts view, with no emails asked for, and nothing else:
  // no sign-in calls, no writes, and the sample file never fetched.
  const rest = calls.filter((c) => c.method !== 'OPTIONS')
  expect(rest.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /rest/v1/passport_counts'])
  expect(new URLSearchParams(rest[0].search).get('select')).not.toContain('email')
  expect(calls.some((c) => c.path.startsWith('/auth/'))).toBe(false)
  expect(sample).toEqual([])
})

test('a passport shows counts, never an event, supplier, date or place', async ({ page }) => {
  await fakeSupabase(page, ROSTER)
  await page.goto('./#/passport/pat-rivera?page=3')
  const book = page.locator('.book__slot')

  // The trainings page: two in person, one virtual, each a numbered stamp.
  await expect(book.getByRole('button', { name: /^Supplier trainings, stamp 1, in person/ })).toBeVisible()
  await expect(book.getByRole('button', { name: /^Supplier trainings, stamp \d, virtual/ })).toBeVisible()
  await book.getByRole('button', { name: /^Supplier trainings, stamp 1,/ }).click()
  const slip = page.getByRole('dialog')
  await expect(slip.getByRole('heading')).toBeVisible()
  await expect(slip).toContainText(/Stamp 1 of 3/)
  await expect(slip).toContainText('Pat Rivera')
  await expect(slip).not.toContainText(MONTHS)
  await slip.getByRole('button', { name: 'Close' }).click()

  // No activity page names a month, a supplier or a city.
  for (const p of [3, 4, 5, 6]) {
    await page.goto(`./#/passport/pat-rivera?page=${p}`)
    const text = await book.first().innerText()
    expect(text, `page ${p}`).not.toMatch(MONTHS)
    expect(text, `page ${p}`).not.toMatch(/Supplier [A-Z]\b|Greenville|Atlanta/)
  }

  // The data page ranks them against everyone.
  await page.goto('./#/passport/pat-rivera?page=2')
  const data = book.getByRole('region', { name: 'Data page', exact: true })
  await expect(data).toContainText('of 3')
  await expect(data).not.toContainText('Not ranked')
})

test('the sponsors page sits after the activities, before the seals', async ({ page }) => {
  await fakeSupabase(page, ROSTER)
  await page.goto('./#/passport/pat-rivera?page=7')
  const sponsors = page.locator('.book__slot').getByRole('region', { name: 'Sponsoring suppliers' })
  await expect(sponsors).toBeVisible()
  for (const tier of ['Platinum', 'Gold', 'Silver']) await expect(sponsors.getByRole('heading', { name: tier })).toBeVisible()
  await expect(sponsors).toContainText('Supplier A')
})

test('the growth target seal shows met, not met, or still to come', async ({ page }) => {
  await fakeSupabase(page, ROSTER)
  const seal = () => page.locator('.book__slot').getByRole('region', { name: 'Growth target seal' })
  // Each page keeps every wording it could show in a hidden sizer, so the
  // check is on what's sealed and what's showing.
  const showing = () => seal().locator('.seal-page__before')
  await page.goto('./#/passport/jo-park?page=10')
  await expect(seal()).toHaveClass(/is-sealed/)
  await expect(seal().getByRole('img', { name: /supplier growth target met/i })).toBeVisible()
  await page.goto('./#/passport/sam-lee?page=10')
  await expect(seal()).not.toHaveClass(/is-sealed/)
  await expect(showing()).toContainText('The supplier growth target wasn’t met this year.')
  await page.goto('./#/passport/pat-rivera?page=10')
  await expect(seal()).not.toHaveClass(/is-sealed/)
  await expect(showing()).toContainText('Supplier growth results land June 30')
})

test('the picker opens anyone’s passport, and the site comes back to the last one opened', async ({ page }) => {
  await fakeSupabase(page, ROSTER)
  await page.goto('./#/standings')
  await page.getByRole('region', { name: 'Scoreboard' }).getByRole('link', { name: 'Pat Rivera' }).first().click()
  await expect(page).toHaveURL(/#\/passport\/pat-rivera/)
  await expect(page).toHaveTitle(/^Pat Rivera’s passport · /)

  await page.getByLabel('Passport of').selectOption({ label: 'Sam Lee' })
  await expect(page).toHaveURL(/#\/passport\/sam-lee/)
  // The router renders the new passport a moment after the address
  // changes; wait for this browser to note it.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('pcp-live-v1'))).toContain('"lastPassport":"sam-lee"')

  // Coming back to the site opens the last passport, not the board.
  await page.goto('./')
  await expect(page).toHaveURL(/#\/passport\/sam-lee$/)
  await expect(page.getByRole('link', { name: 'Standings' })).toBeVisible()
})

// A passport that's qualified celebrates on the cover the first time this
// browser opens it, and only then. Nobody signs in, so it's per browser.
test('a qualified passport celebrates the first time it’s opened here, and not again', async ({ page }) => {
  // After the Spring session, so every count is one that can have happened.
  await page.clock.setFixedTime(new Date('2027-06-20T15:00:00'))
  const done = { slug: 'qi-done', name: 'Qi Done', team: 'POSB', in_person_training: 4, virtual_training: 0, supplier_fair: 2, hub_training: 2, club_express: 2, club_express_fall: 1, quota: 1, growth_target_met: true }
  await fakeSupabase(page, { rows: [...ROSTER.rows, done] })
  await page.goto('./#/passport/qi-done?page=4')
  const cover = page.locator('.book__slot .cover')
  await expect(cover).toHaveClass(/is-sealed/)
  await expect(page.getByText('Qi Done met all six minimums. The President’s Club seal is on the cover.')).toBeAttached()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('pcp-live-v1'))).toContain('"celebrated":["qi-done"]')

  await page.goto('./#/passport/qi-done?page=4')
  await page.reload()
  await expect(page).toHaveURL(/page=4$/)
  await expect(page.locator('.book__slot .cover')).toHaveCount(0)
  await expect(page.locator('.cover.is-celebrating')).toHaveCount(0)
})

// A remembered passport that's no longer in the data (or junk in storage)
// mustn't strand the visitor on "No passport": home is Standings then.
test('a last passport that’s gone, or junk in storage, lands on the standings', async ({ page }) => {
  await fakeSupabase(page, ROSTER)
  for (const stored of ['{"lastPassport":"gone-rep"}', 'null', '{oops']) {
    await page.addInitScript((value) => localStorage.setItem('pcp-live-v1', value), stored)
    await page.goto('./')
    await expect(page, stored).toHaveURL(/#\/standings$/)
    await expect(page.getByRole('heading', { name: 'Standings', exact: true })).toBeVisible()
  }
})

test('no reps yet says so, and a failed read says so with a way to try again', async ({ page }) => {
  await fakeSupabase(page, { rows: [] })
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'No passports yet' })).toBeVisible()
  await expect(page.getByText(/attendance import adds them/)).toBeVisible()

  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await fakeSupabase(page, { ...ROSTER, fail: true })
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Couldn’t load the passport data')
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await fakeSupabase(page, ROSTER)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Standings', exact: true })).toBeVisible()
})

test('?demo opens the demo even when Supabase is set up', async ({ page }) => {
  const calls = await fakeSupabase(page, ROSTER)
  await page.goto('./?demo#/passport/hannah-kowalski')
  await expect(page.getByRole('button', { name: 'Demo', exact: true })).toBeVisible()
  await expect(page.getByLabel('Passport of')).toBeVisible()
  expect(calls).toEqual([])
})

test('a service role key in config.js is refused and the demo runs instead', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  const calls = await fakeSupabase(page, ROSTER, SERVICE)
  await page.goto('./')
  await expect(page.getByRole('button', { name: 'Demo', exact: true })).toBeVisible()
  expect(errors.some((e) => e.includes('service role key'))).toBe(true)
  expect(calls).toEqual([])
})
