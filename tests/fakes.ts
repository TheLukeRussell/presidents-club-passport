// Shared fakes for the live passport's tests: a made-up Supabase project
// answered entirely in the browser, and a stand-in for PostHog that records
// what would have been sent. Nothing here reaches a real service.

import { gunzipSync } from 'node:zlib'
import type { Page, Route } from '@playwright/test'

export const SUPABASE = 'https://pcp-test.supabase.co'
export const POSTHOG = 'https://us.i.posthog.com'
// A made-up anon key. Its middle part says role "anon", which is all the app
// checks before using it.
export const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
export const ANON = `${b64({ alg: 'HS256' })}.${b64({ role: 'anon', iss: 'supabase' })}.test`
export const SERVICE = `${b64({ alg: 'HS256' })}.${b64({ role: 'service_role', iss: 'supabase' })}.test`

// One row of public.passport_counts, the only thing the live passport reads.
export interface CountsRow {
  slug: string
  name: string
  team: string | null
  in_person_training: number
  virtual_training: number
  supplier_fair: number
  hub_training: number
  club_express: number
  club_express_fall: number
  quota: number
  growth_target_met: boolean | null
}

// What the fake project answers with: the view's rows, or a failure.
export interface Fake {
  rows: CountsRow[]
  fail?: boolean
}

export const config = (key: string, posthogKey = '') =>
  `window.PASSPORT_CONFIG = { supabaseUrl: '${SUPABASE}', supabaseAnonKey: '${key}', posthogKey: '${posthogKey}', posthogHost: '${posthogKey ? POSTHOG : ''}' }`

// Serves config.js and plays Supabase. Returns every call it saw.
export async function fakeSupabase(page: Page, fake: Fake, key = ANON, posthogKey = '') {
  const calls: { method: string; path: string; search: string; body: unknown }[] = []
  await page.route('**/config.js', (route) => route.fulfill({ contentType: 'application/javascript', body: config(key, posthogKey) }))
  await page.route(`${SUPABASE}/**`, async (route: Route) => {
    const request = route.request()
    const url = new URL(request.url())
    calls.push({ method: request.method(), path: url.pathname, search: url.search, body: request.postData() })
    const json = (status: number, value: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) })
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204 })
    if (url.pathname === '/rest/v1/passport_counts') {
      return fake.fail ? json(500, { code: 'XX000', message: 'the database is down for a moment' }) : json(200, fake.rows)
    }
    return json(404, { message: `not faked: ${url.pathname}` })
  })
  return calls
}

const counts = (slug: string, name: string, team: string, over: Partial<CountsRow>): CountsRow => ({
  slug,
  name,
  team,
  in_person_training: 0,
  virtual_training: 0,
  supplier_fair: 0,
  hub_training: 0,
  club_express: 0,
  club_express_fall: 0,
  quota: 0,
  growth_target_met: null,
  ...over,
})

// Three made-up reps: Jo has done everything that's happened so far (Club
// Express Spring and the quota are still to come) and met the growth target,
// Pat is part way, and Sam's growth target came in not met.
export const ROSTER: Fake = {
  rows: [
    counts('jo-park', 'Jo Park', 'Networking', { in_person_training: 4, virtual_training: 1, supplier_fair: 2, hub_training: 2, club_express: 1, club_express_fall: 1, quota: 0, growth_target_met: true }),
    counts('pat-rivera', 'Pat Rivera', 'POSB', { in_person_training: 2, virtual_training: 1, supplier_fair: 1, hub_training: 1, club_express: 1, club_express_fall: 1 }),
    counts('sam-lee', 'Sam Lee', 'Communications', { in_person_training: 1, growth_target_met: false }),
  ],
}

// A stand-in for PostHog: answers every request to it and keeps the events
// that would have been sent, decoded, whatever compression posthog-js used.
// posthog-js puts distinct_id inside properties.
export interface Sent {
  event: string
  properties: Record<string, unknown> & { distinct_id?: string }
  raw: string
}

function decode(body: Buffer | null, url: URL): string {
  if (!body?.length) return ''
  if (url.searchParams.get('compression') === 'gzip-js' || (body[0] === 0x1f && body[1] === 0x8b)) return gunzipSync(body).toString('utf8')
  const text = body.toString('utf8')
  if (text.startsWith('data=')) return Buffer.from(decodeURIComponent(text.slice(5)), 'base64').toString('utf8')
  return text
}

export async function fakePostHog(page: Page) {
  const requests: string[] = []
  const events: Sent[] = []
  await page.route(/https:\/\/[a-z0-9.-]*posthog\.com\//, async (route: Route) => {
    const request = route.request()
    const url = new URL(request.url())
    requests.push(`${request.method()} ${url.pathname}`)
    const raw = decode(request.postDataBuffer(), url)
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as unknown
        const list = (Array.isArray(parsed) ? parsed : ((parsed as { batch?: unknown[] }).batch ?? [parsed])) as Sent[]
        for (const e of list) if (e && typeof e === 'object' && 'event' in e) events.push({ ...e, raw: JSON.stringify(e) })
      } catch {
        // Not an event payload.
      }
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 1 }) })
  })
  const named = (name: string) => events.filter((e) => e.event === name)
  return { requests, events, named }
}
