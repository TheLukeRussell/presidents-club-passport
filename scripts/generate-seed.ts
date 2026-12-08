// Writes supabase/seed.sql from the demo's sample data, so a new Supabase
// project can start with the same 60 test reps and their numbers. It only
// writes the file: nothing here connects to a database. Run it with
//   npm run seed
// or point it at another file shaped like passport-2027.json:
//   npm run seed -- path/to/data.json
//
// The database keeps a running tally: each contributor's file adds what's
// new per rep, and the passport shows the sums. So the seed is a set of
// pretend files, one per contributor per month, as if each team had sent a
// monthly total:
//   - seed-roster, dated a month before the year starts: every rep, name
//     and team, with no numbers, so reps with nothing yet still get a
//     passport, and so there's something to see before the first month ends.
//   - seed-trainings (in person and virtual), seed-fairs, seed-hub and
//     seed-club-express, one file a month each, dated the month's last day.
// Each one goes in through public.record_import, the same function the
// importer calls, so the seed follows the same rules as a real file.
//
// The sample's stamps run January to October 2027, and the database refuses
// a file dated after today. So a month goes in once it's over (US Eastern),
// and running the seed again later adds the months that have closed since.
//
// Nothing real goes in the seed, even if the input has it:
//   - A rep whose email isn't @example.com is swapped for a numbered test rep
//     (test.rep.01@example.com, "Test Rep 01"). The sample's reps are already
//     made up and use example.com, so they come through as they are.
//   - The tally holds counts only, never an event, supplier or course, so
//     none of those names reach the file. A last check fails the run if one
//     did anyway, or if any email isn't example.com.
//
// The SQL only adds. Each pretend file has a fixed fingerprint, and one
// that's already in is skipped, so running it twice is harmless. It never
// updates or deletes anything.

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CLUB_EXPRESS, ISSUE_DATE, PROGRAM_TIME_ZONE, SUPPLIERS, TEAMS } from '../src/config.ts'
import { activityTypeOf } from '../src/data/activity-types.ts'
import type { RepRow, StampRow } from '../src/data/types.ts'
import { contentKey, KINDS, ONCE, type Kind, type RecordImportPayload, type RepRow as FileRow } from '../src/lib/imports.ts'
import { cleanData } from '../src/lib/sheet.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'supabase', 'seed.sql')

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const here = process.env.INIT_CWD ?? process.cwd()
const input = process.argv[2] ? resolve(here, process.argv[2]) : join(ROOT, 'public', 'data', 'passport-2027.json')
const body = JSON.parse(readFileSync(input, 'utf8')) as { reps?: unknown; stamps?: unknown }
if (!Array.isArray(body.reps) || !Array.isArray(body.stamps)) fail(`${input} should have a list of reps and a list of stamps.`)
const { data, problems } = cleanData(body.reps as Record<string, unknown>[], body.stamps as Record<string, unknown>[])
if (problems.length) console.warn(`${problems.length} rows skipped or fixed on the way in:\n  ${problems.join('\n  ')}`)

// Reps ----------------------------------------------------------------------------

// Reps whose email isn't example.com become numbered test reps, in the order
// they appear, keeping their team.
let swapped = 0
const repEmail = new Map<string, string>()
const reps: RepRow[] = data.reps.map((rep) => {
  if (rep.rep_email.endsWith('@example.com')) {
    repEmail.set(rep.rep_email, rep.rep_email)
    return rep
  }
  swapped += 1
  const n = String(swapped).padStart(2, '0')
  const email = `test.rep.${n}@example.com`
  repEmail.set(rep.rep_email, email)
  return { ...rep, rep_email: email, rep_name: `Test Rep ${n}` }
})
const repByEmail = new Map(reps.map((r) => [r.rep_email, r]))

// Stamps to counts --------------------------------------------------------------

// Which kind of count a sample stamp is. Club Express goes to Fall or Spring
// by its day; anything else isn't a session the program has.
function kindOf(row: StampRow): Kind | string {
  if (row.activity === 'club') {
    const session = CLUB_EXPRESS.find((s) => s.date === row.date)
    if (!session) return `a Club Express stamp dated ${row.date}, which isn't the day of either session`
    return session.season === 'fall' ? 'club_express_fall' : 'club_express_spring'
  }
  if (row.activity === 'growth') return 'a supplier growth target, which is a result rather than a count'
  const type = activityTypeOf(row.activity, row.format)
  return type as Kind
}

// Who would send each kind, as the pretend contributors.
const CONTRIBUTOR: Record<Kind, string> = {
  in_person_training: 'seed-trainings',
  virtual_training: 'seed-trainings',
  supplier_fair: 'seed-fairs',
  hub_training: 'seed-hub',
  club_express_fall: 'seed-club-express',
  club_express_spring: 'seed-club-express',
  quota: 'seed-quota',
}

// The last day of a YYYY-MM month.
const monthEnd = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

// file → rep → kind → amount. The same activity stamped twice for a rep
// counts once, like the demo: the same event on the same day, or the same
// Hub course on any day. Sessions and the quota count once in all.
const files = new Map<string, { contributor: string; month: string; amounts: Map<string, Partial<Record<Kind, number>>> }>()
const seen = new Set<string>()
const skipped: string[] = []
for (const row of [...data.stamps].sort((a, b) => a.date.localeCompare(b.date))) {
  const email = repEmail.get(row.rep_email)!
  const kind = kindOf(row)
  if (!(KINDS as readonly string[]).includes(kind)) {
    skipped.push(`${email}: ${kind}`)
    continue
  }
  const k = kind as Kind
  const key = ONCE.includes(k) ? `${email}|${k}` : `${email}|${k}|${row.event.toLowerCase()}|${k === 'hub_training' ? '' : row.date}`
  if (seen.has(key)) continue
  seen.add(key)
  const month = row.date.slice(0, 7)
  const contributor = CONTRIBUTOR[k]
  const id = `${contributor}:${month}`
  const file = files.get(id) ?? { contributor, month, amounts: new Map() }
  const amounts = file.amounts.get(email) ?? {}
  amounts[k] = (amounts[k] ?? 0) + 1
  file.amounts.set(email, amounts)
  files.set(id, file)
}
if (skipped.length) console.warn(`${skipped.length} stamps left out:\n  ${skipped.join('\n  ')}`)

// Pretend files -----------------------------------------------------------------

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
// The roster is dated a month before the year starts (${ISSUE_DATE}), so the reps
// can be loaded ahead of it: the database refuses a file dated after today.
// It holds no numbers, so it can't count toward the year.
const START = '2026-12-01'
if (START >= ISSUE_DATE) fail(`The roster (${START}) should be dated before the year starts (${ISSUE_DATE}).`)

const repEntry = (r: RepRow) => ({ email: r.rep_email, name: r.rep_name, team: r.team || null })

const payloads: RecordImportPayload[] = []

// The roster: everyone, before any numbers.
payloads.push({
  contributor: 'seed-roster',
  file_name: `seed-roster ${START} (sample data)`,
  file_sha256: sha256(`seed:seed-roster:${START}`),
  content_sha256: sha256(`seed:roster:${reps.map((r) => r.rep_email).sort().join('\n')}`),
  as_of: START,
  row_count: reps.length,
  reps: reps.map(repEntry),
  contributions: [],
  growth: [],
})

const byMonthThenName = [...files.values()].sort((a, b) => a.month.localeCompare(b.month) || a.contributor.localeCompare(b.contributor))
for (const file of byMonthThenName) {
  const emails = [...file.amounts.keys()].sort()
  // The same fingerprint of what it says that the importer takes, so a real
  // file with the very same numbers is flagged as a repeat.
  const rows: FileRow[] = emails.map((email, i) => ({ line: i + 2, email, name: null, team: null, amounts: file.amounts.get(email)!, growth: null }))
  payloads.push({
    contributor: file.contributor,
    file_name: `${file.contributor} ${file.month} (sample data)`,
    file_sha256: sha256(`seed:${file.contributor}:${file.month}`),
    content_sha256: sha256(contentKey(rows)),
    as_of: monthEnd(file.month),
    row_count: emails.length,
    // Names and teams come along too, the same as the roster's, so each file
    // stands on its own.
    reps: emails.map((email) => repEntry(repByEmail.get(email)!)),
    contributions: emails.flatMap((email) =>
      KINDS.filter((k) => file.amounts.get(email)![k]).map((kind) => ({ email, kind, amount: file.amounts.get(email)![kind]! })),
    ),
    growth: [],
  })
}

// SQL ---------------------------------------------------------------------------

const json = payloads.map((p) => `  ${JSON.stringify(p)}`).join(',\n')
if (json.includes('$seed$')) fail('Stopped: the data contains the SQL quote marker $seed$. Nothing was written.')
const numbers = payloads.reduce((n, p) => n + p.contributions.reduce((m, c) => m + c.amount, 0), 0)

const sql = `-- Test data for a new Supabase project: the demo's made-up reps and their
-- numbers, as pretend monthly files from pretend contributors.
--
-- Generated by scripts/generate-seed.ts from ${relative(ROOT, input) || input}. Don't edit
-- it by hand: change the script or the data and run \`npm run seed\` again.
--
-- Run it after the migrations, as the postgres role (the SQL editor does).
-- Each file goes in through public.record_import, the same as a real one.
-- It only adds: a file that's already in is skipped, so it's safe to run
-- twice, and it never updates or deletes.
--
-- ${payloads.length} files: the roster on ${START}, then one per contributor per month,
-- dated the month's last day. The database refuses a file dated after today,
-- so only the months that are over (${PROGRAM_TIME_ZONE}) go in. Run it again later
-- and the rest arrive as their months close.
--
-- No quota or supplier growth-target results: those come once the year
-- closes. Each rep's passport address (slug) is filled in by the database.

do $do$
declare
  file jsonb;
  today date := (now() at time zone '${PROGRAM_TIME_ZONE}')::date;
  added int := 0;
begin
  for file in
    select value from jsonb_array_elements($seed$[
${json}
]$seed$::jsonb) with ordinality as f(value, n)
    order by (value->>'as_of')::date, n
  loop
    -- Not yet: its month isn't over.
    continue when (file->>'as_of')::date > today;
    -- Already in, from an earlier run.
    continue when exists (select 1 from public.imports i where i.file_sha256 = file->>'file_sha256');
    perform public.record_import(file);
    added := added + 1;
  end loop;
  raise notice 'Seed: % new files imported.', added;
end
$do$;
`

// Last line of defence: no supplier, product or event name, and no email
// that isn't example.com, made it into the file. Team names are the
// company's own business units (one shares a supplier's name), so they're
// checked against the known list and left out of the name check.
const unknownTeam = reps.find((r) => r.team && !(TEAMS as readonly string[]).includes(r.team))
if (unknownTeam) fail(`Stopped: ${unknownTeam.rep_email} is on team “${unknownTeam.team}”, which isn't one of ${TEAMS.join(', ')}. Nothing was written.`)
const withoutTeams = JSON.stringify(payloads.map((p) => ({ ...p, reps: p.reps.map((r) => ({ ...r, team: null })) })))
const PRODUCTS = ['Meraki', 'Instant On', 'Toughbook', 'Mist']
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const names = [...new Set([...SUPPLIERS, ...PRODUCTS, ...data.stamps.map((s) => s.supplier).filter(Boolean), ...data.stamps.map((s) => s.event).filter(Boolean)])]
const leaks = names.filter((name) => new RegExp(`\\b${escapeRegExp(name)}\\b`, 'i').test(withoutTeams))
if (leaks.length) fail(`Stopped: the seed would still name ${leaks.join(', ')}. Nothing was written.`)
const emails = json.match(/[a-z0-9._%+-]+@[a-z0-9.-]+/gi) ?? []
const badEmail = emails.find((e) => !e.toLowerCase().endsWith('@example.com'))
if (badEmail) fail(`Stopped: ${badEmail} isn't an example.com address. Nothing was written.`)

mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, sql)
console.log(
  `Wrote ${reps.length} reps${swapped ? ` (${swapped} swapped for test reps)` : ''} and ${numbers} numbers in ${payloads.length} files to ${relative(ROOT, OUT)}`,
)
