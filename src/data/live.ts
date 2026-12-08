// The live passport's side of Supabase: one read of public.passport_counts,
// the view that gives every rep's name, team and how many of each stamp they
// have, plus their supplier growth-target result. It's public: nobody signs
// in, and the view has no emails, events, suppliers, dates or places, so
// there's nothing more to show. Nothing here writes to the database.
//
// The counts are turned into the same PassportData the demo's JSON file
// gives, with one stand-in stamp per count, so everything downstream (the
// rules, the book, the board) works the same either way. A stand-in has no
// event, supplier, date or place, and the passport never shows those.

import type { SupabaseClient } from '@supabase/supabase-js'
import { clubExpress, type Activity } from '../config'
import { runtime } from '../runtime'
import { DataError } from './source'
import type { GrowthRow, PassportData, RepRow, StampRow, TrainingFormat } from './types'

let client: Promise<SupabaseClient> | null = null

// One client for the whole app, made on first use. The library is fetched
// then too, so the demo never downloads it. There's no sign-in, so it keeps
// no session and never looks at the address bar.
export function supabase(): Promise<SupabaseClient> {
  const settings = runtime.supabase
  if (!settings) return Promise.reject(new Error('Supabase isn’t set up in config.js'))
  client ??= import('@supabase/supabase-js')
    .then(({ createClient }) =>
      createClient(settings.url, settings.anonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      }),
    )
    .catch((error: unknown) => {
      // A failed download (a flaky phone connection, say) mustn't stick:
      // forget it so the next try fetches the library again.
      client = null
      throw error
    })
  return client
}

// One row of public.passport_counts.
export interface CountsRow {
  slug: string
  name: string
  team: string | null
  in_person_training: number
  virtual_training: number
  supplier_fair: number
  hub_training: number
  club_express: number
  // How many of the Club Express stamps are for Fall (0 or 1); the rest are
  // Spring. Needed on the Fall day itself, when a count of one could be
  // either.
  club_express_fall: number
  quota: number
  growth_target_met: boolean | null
}

const COLUMNS = 'slug, name, team, in_person_training, virtual_training, supplier_fair, hub_training, club_express, club_express_fall, quota, growth_target_met'

// A count from the view, or 0 for anything that isn't a whole number.
const count = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0)

// n stand-in stamps for one kind. Their event names only keep them apart
// (lib/model.ts makes each stamp's id from it) and put them in order; the
// passport never prints them. "001", so the tenth sorts after the ninth.
function standIns(rep: string, n: number, activity: Activity, name: string, format: TrainingFormat | ''): StampRow[] {
  return Array.from({ length: n }, (_, i) => ({
    rep_email: rep,
    activity,
    event: `${name} ${String(i + 1).padStart(3, '0')}`,
    supplier: '',
    date: '',
    format,
    location: '',
  }))
}

// Club Express is two set events and the rule is both, so the rules match
// each stamp to one of them. The view says how many stamps a rep has and how
// many of those are for Fall; the rest are Spring. A bare count isn't enough
// on the Fall day: one stamp could be Spring (Fall still to come today, so on
// track) or Fall (Spring missed, so out of reach). Anything past the two (an
// extra session, say) stays unmatched and doesn't count, as in the demo.
function clubStandIns(rep: string, n: number, fall: number): StampRow[] {
  const sessions = fall > 0 ? [clubExpress('fall'), clubExpress('spring')] : [clubExpress('spring')]
  return Array.from({ length: n }, (_, i) => ({
    rep_email: rep,
    activity: 'club' as const,
    event: sessions[i]?.title ?? `Club Express extra ${String(i + 1).padStart(3, '0')}`,
    supplier: '',
    date: '',
    format: 'in person' as const,
    location: '',
  }))
}

// Turns the view's rows into PassportData. The rep's slug stands in for the
// email that ties a rep to their stamps: the live passport never sees emails.
export function countsToData(rows: CountsRow[]): PassportData {
  const reps: RepRow[] = []
  const stamps: StampRow[] = []
  const growth: GrowthRow[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const key = typeof row.slug === 'string' ? row.slug.trim() : ''
    const name = typeof row.name === 'string' ? row.name.trim() : ''
    if (!key || !name || seen.has(key)) continue
    seen.add(key)
    reps.push({ rep_email: key, rep_name: name, team: typeof row.team === 'string' ? row.team : '', start_date: '' })
    stamps.push(
      ...standIns(key, count(row.in_person_training), 'training', 'In-person training', 'in person'),
      ...standIns(key, count(row.virtual_training), 'training', 'Virtual training', 'virtual'),
      ...standIns(key, count(row.supplier_fair), 'fair', 'Supplier fair', 'in person'),
      ...standIns(key, count(row.hub_training), 'hub', 'Hub course', ''),
      ...clubStandIns(key, count(row.club_express), count(row.club_express_fall)),
      ...standIns(key, Math.min(count(row.quota), 1), 'quota', 'Sales growth quota', ''),
    )
    if (typeof row.growth_target_met === 'boolean') growth.push({ rep_email: key, met: row.growth_target_met })
  }
  return { reps, stamps, growth }
}

// Everyone's passport, from the public counts view. It's the one thing the
// anon key can read: the tables behind it are shut to the browser, and the
// view only hands out counts (see the create_passport_counts_view migration).
export async function loadLiveData(signal?: AbortSignal): Promise<PassportData> {
  const db = await supabase()
  const result = await db
    .from('passport_counts')
    .select(COLUMNS)
    .order('name')
    .abortSignal(signal ?? new AbortController().signal)
  if (result.error) throw new DataError(`Supabase wouldn’t return the passport counts: ${result.error.message}`)
  return countsToData((result.data ?? []) as unknown as CountsRow[])
}
