// Imports a contributor's spreadsheet into Supabase: one row per rep, with
// how many of each activity they've done since that contributor's last
// file. Each file adds to every rep's tally.
//
//   npm run import:passport -- --from fairs-team fairs-december.xlsx            (dry run)
//   npm run import:passport -- --from fairs-team fairs-december.xlsx --apply    (does it)
//   npm run import:passport -- --list                                        (files so far)
//   npm run import:passport -- --void 3f2a9c1e --reason "Sent November twice" (dry run, then --apply)
//
// A dry run is the default and writes nothing. It still reads the database
// so it can say exactly what changes, rep by rep. Only --apply writes, and
// then the whole file goes in at once (record_import in Supabase) or none
// of it does. Nothing is ever deleted:
//   - The same file can't be imported twice: it would count twice. A copy
//     that was opened and saved again is caught by what it says, and needs
//     --allow-repeat if it really is new.
//   - A file that was wrong is voided: everything it added stops counting
//     and it stays on record. A single wrong number is put right in a later
//     file with a negative amount, like -1.
//   - The supplier growth target is a result, not a count: the latest
//     report counts. The dry run lists every rep a file would take it away
//     from under a !! warning.
//
// Options:
//   --from <name>        who sent it. Their column map, if they have one, is
//                        import-maps/<name>.json; without one the standard
//                        column names are used (see templates/).
//   --as-of YYYY-MM-DD   the day the file covers up to (default: today).
//   --sheet <name>       which sheet of an .xlsx to read (default: the
//                        map's, or the first).
//   --update-names       let the file's names replace the ones on record.
//                        Without it a rep's name is only set when they're new.
//   --allow-repeat       import a file whose numbers match an earlier one.
//   --allow-unread       import a file with columns that look like counts
//                        but aren't ones it knows (their numbers are left
//                        out). Better: add them to the column map.
//
// It needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in a .env file at the
// repo root (copy .env.example). Without them it only checks the file. The
// service role key can change anything in the project, so it stays in .env,
// which is gitignored. Never put it in public/config.js, front-end code or
// a commit.
//
// Real files have real names and emails in them, and *.csv and *.xlsx are
// gitignored, so keep them outside the repo or let the ignore rule cover it.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { PROGRAM_TIME_ZONE } from '../src/config.ts'
import { guessSeparator, parseCsv } from '../src/lib/csv.ts'
import { CONTRIBUTOR, contentKey, KIND_NAMES, KINDS, parseColumnMap, planImport, planIsEmpty, planVoid, readRows } from '../src/lib/imports.ts'
import { todayInProgram } from '../src/lib/today.ts'
import { readXlsx, XlsxError } from '../src/lib/xlsx.ts'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const USAGE = `Usage:
  npm run import:passport -- --from <name> <file.xlsx|file.csv> [--as-of YYYY-MM-DD] [--sheet <name>] [--update-names] [--allow-repeat] [--allow-unread] [--apply]
  npm run import:passport -- --list [--from <name>]
  npm run import:passport -- --void <import id> --reason "why" [--apply]`
const CHUNK = 100 // rows per request, which keeps each request's address well under server limits

function fail(message) {
  console.error(`\n${message}\n`)
  process.exit(1)
}

// A refusal, ending "Nothing was written." exactly once: the database's own
// messages often say it already.
const nothingWritten = (message) =>
  /Nothing was written\.?$/.test(message) ? message : `${String(message).replace(/[.\s]+$/, '')}. Nothing was written.`

// Arguments -------------------------------------------------------------------

const argv = process.argv.slice(2)
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(USAGE)
  process.exit(0)
}
const FLAGS = ['--apply', '--list', '--update-names', '--allow-repeat', '--allow-unread']
const VALUED = ['--from', '--as-of', '--sheet', '--void', '--reason']
const options = {}
const files = []
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i]
  if (FLAGS.includes(arg)) options[arg] = true
  else if (VALUED.includes(arg)) {
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) fail(`${arg} needs a value.\n${USAGE}`)
    options[arg] = value
    i++
  } else if (arg.startsWith('-')) fail(`Don’t know ${arg}.\n${USAGE}`)
  else files.push(arg)
}
const apply = Boolean(options['--apply'])
const mode = options['--list'] ? 'list' : options['--void'] ? 'void' : 'import'
if (mode === 'import' && (files.length !== 1 || !options['--from'])) fail(USAGE)
if (mode !== 'import' && files.length) fail(USAGE)
const contributor = options['--from']
if (contributor && !CONTRIBUTOR.test(contributor)) fail(`“${contributor}” isn’t a contributor name: use lowercase words joined by hyphens, like fairs-team.`)

const today = todayInProgram()

// Supabase ------------------------------------------------------------------------

try {
  process.loadEnvFile(join(ROOT, '.env'))
} catch {
  // No .env. That's fine for checking a file; anything else needs one.
}
const url = process.env.SUPABASE_URL?.trim()
const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()

// Refuse a key that can't be the service role, so a mix-up fails loudly
// instead of reading nothing through row-level security.
function checkKey(value) {
  if (value.startsWith('sb_publishable_')) return 'That’s the publishable (anon) key. The importer needs the secret service role key.'
  if (value.startsWith('sb_secret_')) return null
  const [, payload] = value.split('.')
  if (!payload) return 'SUPABASE_SERVICE_ROLE_KEY doesn’t look like a Supabase key.'
  try {
    const role = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')).role
    if (role !== 'service_role') return `That key is for the “${role}” role. The importer needs the service role key.`
  } catch {
    return 'SUPABASE_SERVICE_ROLE_KEY doesn’t look like a Supabase key.'
  }
  return null
}

let db = null
if (url && key) {
  const problem = checkKey(key)
  if (problem) fail(problem)
  let address
  try {
    address = new URL(url)
  } catch {
    fail('SUPABASE_URL isn’t a web address. It looks like https://your-project-ref.supabase.co.')
  }
  if (!['https:', 'http:'].includes(address.protocol)) fail('SUPABASE_URL should start with https://.')
  db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
} else if (apply || mode !== 'import') {
  fail('This needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env at the repo root (see .env.example). Nothing was written.')
}

const chunks = (items, size = CHUNK) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))

async function must(promise, what) {
  const { data, error } = await promise
  if (error) throw new Error(`${what}: ${error.message}`)
  return data
}

// Every row of a query, a page at a time. It stops at the first empty page,
// not the first short one, because a project can be set to return fewer
// rows per request than asked for.
async function all(build, what) {
  const rows = []
  for (let from = 0; ; ) {
    const page = await must(build().range(from, from + 999), what)
    if (!page.length) return rows
    rows.push(...page)
    from += page.length
  }
}

// Every import so far, newest first (seq is the order they went in). There
// are a few a month, so all of them is fine.
const readImports = () =>
  all(
    () =>
      db
        .from('imports')
        .select('id, contributor, file_name, file_sha256, content_sha256, as_of, row_count, imported_at, seq, voided_at, void_reason')
        .order('seq', { ascending: false }),
    'Reading imports',
  )

// Reps by email as the passport shows them now (their current name and team
// come from rep_details, which follows the files that aren't voided), and
// their raw sums by kind from those files.
async function readState(emails) {
  const found = []
  for (const part of chunks(emails)) {
    found.push(...(await all(() => db.from('reps').select('id, email').in('email', part).order('email'), 'Reading reps')))
  }
  const details = new Map()
  for (const part of chunks(found.map((r) => r.id))) {
    for (const d of await all(() => db.from('rep_details').select('rep_id, name, team, listed').in('rep_id', part).order('rep_id'), 'Reading rep details')) {
      details.set(d.rep_id, d)
    }
  }
  const reps = found.map((r) => ({ id: r.id, email: r.email, name: details.get(r.id)?.name ?? '', team: details.get(r.id)?.team ?? null, listed: details.get(r.id)?.listed ?? false }))
  const imports = await readImports()
  const voided = new Set(imports.filter((i) => i.voided_at).map((i) => i.id))
  const emailOf = new Map(reps.map((r) => [r.id, r.email]))
  const sums = new Map()
  const growth = []
  for (const part of chunks(reps.map((r) => r.id))) {
    const rows = await all(() => db.from('contributions').select('rep_id, kind, amount, import_id').in('rep_id', part).order('id'), 'Reading contributions')
    for (const row of rows) {
      if (voided.has(row.import_id)) continue
      const email = emailOf.get(row.rep_id)
      const entry = sums.get(email) ?? Object.fromEntries(KINDS.map((k) => [k, 0]))
      entry[row.kind] += row.amount
      sums.set(email, entry)
    }
    for (const g of await all(() => db.from('growth_targets').select('rep_id, met, reported_on').in('rep_id', part).order('rep_id'), 'Reading growth targets')) {
      growth.push({ email: emailOf.get(g.rep_id), met: g.met, reported_on: g.reported_on })
    }
  }
  return {
    reps: reps.map(({ email, name, team, listed }) => ({ email, name, team, listed })),
    sums: [...sums].map(([email, s]) => ({ email, sums: s })),
    growth,
    imports,
  }
}

// Printing ------------------------------------------------------------------------

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
// Long lists stop at 25 lines, with a count of the rest. Pass Infinity for a
// list that must be read in full before --apply.
const show = (label, lines, limit = 25) => {
  if (!lines.length) return
  console.log(`\n${label}`)
  for (const line of lines.slice(0, limit)) console.log(`  ${line}`)
  if (lines.length > limit) console.log(`  …and ${lines.length - limit} more`)
}
const describeChanges = (c) => `${c.email}  ${c.changes.map((x) => `${KIND_NAMES[x.kind]} ${x.before} → ${x.after}`).join(', ')}`
const metWord = (met) => (met === null ? 'none yet' : met ? 'met' : 'not met')
// Totals that would sit below zero underneath. The passport shows 0, but the
// next +1 for that rep and kind would only cancel the shortfall, so it's
// worth fixing now: usually a -1 in this or an earlier file that should go.
const warnBelowZero = (belowZero) => {
  if (!belowZero.length) return
  show(
    `!! ${plural(belowZero.length, 'total')} would end up below zero. The passport shows 0, but the next +1 for that rep would be swallowed. Check each one:`,
    belowZero.map((b) => `!! ${b.email}  ${KIND_NAMES[b.kind]} ${b.total}`),
    Infinity,
  )
}
const day = (timestamp) => String(timestamp).slice(0, 10)

// --list ------------------------------------------------------------------------

if (mode === 'list') {
  let imports = await readImports().catch((error) => fail(error.message))
  if (contributor) imports = imports.filter((i) => i.contributor === contributor)
  if (!imports.length) {
    console.log(`\nNo imports yet${contributor ? ` from ${contributor}` : ''}.\n`)
    process.exit(0)
  }
  console.log(`\n${plural(imports.length, 'import')}${contributor ? ` from ${contributor}` : ''}, newest first:\n`)
  for (const i of imports) {
    console.log(`  ${i.id.slice(0, 8)}  ${day(i.imported_at)}  as of ${i.as_of}  ${i.contributor.padEnd(14)} ${plural(i.row_count, 'row').padEnd(9)} ${i.file_name}${i.voided_at ? `  VOIDED ${day(i.voided_at)}: ${i.void_reason}` : ''}`)
  }
  console.log('\nVoid one with --void <id> --reason "why" (a dry run first).\n')
  process.exit(0)
}

// --void ------------------------------------------------------------------------

if (mode === 'void') {
  const wanted = String(options['--void']).toLowerCase()
  if (!/^[0-9a-f-]{8,36}$/.test(wanted)) fail('--void takes an import’s id, or its first 8 characters, from --list.')
  const imports = await readImports().catch((error) => fail(error.message))
  const matches = imports.filter((i) => i.id.startsWith(wanted))
  if (!matches.length) fail(`No import starts with ${wanted}. See --list.`)
  if (matches.length > 1) fail(`More than one import starts with ${wanted}. Give more of the id.`)
  const target = matches[0]
  if (target.voided_at) fail(`That import was already voided on ${day(target.voided_at)}: ${target.void_reason}`)

  const contributions = await all(() => db.from('contributions').select('rep_id, kind, amount').eq('import_id', target.id).order('id'), 'Reading its contributions').catch((error) => fail(error.message))
  const reports = await all(() => db.from('growth_reports').select('rep_id, met').eq('import_id', target.id).order('id'), 'Reading its growth reports').catch((error) => fail(error.message))
  const listings = await all(() => db.from('rep_listings').select('rep_id, name, team').eq('import_id', target.id).order('rep_id'), 'Reading the reps it listed').catch((error) => fail(error.message))
  const repIds = [...new Set([...contributions, ...reports, ...listings].map((c) => c.rep_id))]
  const reps = []
  for (const part of chunks(repIds)) reps.push(...(await all(() => db.from('reps').select('id, email, name').in('id', part).order('id'), 'Reading reps').catch((error) => fail(error.message))))
  const repById = new Map(reps.map((r) => [r.id, r]))
  const state = await readState(reps.map((r) => r.email)).catch((error) => fail(error.message))
  const { counts: changes, belowZero } = planVoid(
    contributions.map((c) => ({ email: repById.get(c.rep_id).email, name: repById.get(c.rep_id).name, kind: c.kind, amount: c.amount })),
    state.sums,
  )

  // What the passport shows for each rep the file listed, now and once it's
  // voided, worked out the way rep_details does: the latest listing from a
  // file that isn't voided gives the name and team, and a rep with none
  // left drops off the passport.
  const everyListing = []
  for (const part of chunks(repIds)) {
    everyListing.push(...(await all(() => db.from('rep_listings').select('import_id, rep_id, name, team').in('rep_id', part).order('rep_id'), 'Reading listings').catch((error) => fail(error.message))))
  }
  const seqOf = new Map(imports.map((i) => [i.id, Number(i.seq)]))
  const liveIds = new Set(imports.filter((i) => !i.voided_at).map((i) => i.id))
  const looks = (repId, without) => {
    const mine = everyListing.filter((l) => l.rep_id === repId && liveIds.has(l.import_id) && l.import_id !== without).sort((a, b) => seqOf.get(b.import_id) - seqOf.get(a.import_id))
    return { name: mine.find((l) => l.name)?.name ?? repById.get(repId).name, team: mine.find((l) => l.team)?.team ?? null, listed: mine.length > 0 }
  }
  const leaving = []
  const reverting = []
  for (const id of new Set(listings.map((l) => l.rep_id))) {
    const now = looks(id, null)
    const after = looks(id, target.id)
    const email = repById.get(id).email
    if (now.listed && !after.listed) leaving.push(`${email}  ${now.name}`)
    else if (after.listed) {
      const parts = []
      if (now.name !== after.name) parts.push(`name: ${now.name} → ${after.name}`)
      if (now.team !== after.team) parts.push(`team: ${now.team ?? '(blank)'} → ${after.team ?? '(blank)'}`)
      if (parts.length) reverting.push(`${email}  ${parts.join(', ')}`)
    }
  }

  console.log(`\nVoid import ${target.id}`)
  console.log(`  ${target.file_name}, from ${target.contributor}, as of ${target.as_of}, imported ${day(target.imported_at)}, ${plural(target.row_count, 'row')}`)
  console.log(apply ? 'APPLYING: it will stop counting.' : 'DRY RUN: nothing will be written. Run again with --apply to void it.')
  // A file's correction (-1) goes away too, so a count can go up as well.
  show(`Counts that change (${changes.length}):`, changes.map(describeChanges))
  warnBelowZero(belowZero)
  if (reports.length) {
    show(`Growth-target results from this file stop counting (${reports.length}); each rep’s report before it counts again:`, reports.map((g) => `${repById.get(g.rep_id).email}  ${metWord(g.met)}`), Infinity)
  }
  show(`Reps only this file lists, who leave the passport (${leaving.length}):`, leaving, Infinity)
  show(`Names and teams that go back to an earlier file’s (${reverting.length}):`, reverting, Infinity)
  if (!changes.length && !reports.length && !leaving.length && !reverting.length) console.log('\nNothing it added still shows: voiding it changes nothing on the passport.')
  const reason = options['--reason']?.trim()
  if (!apply) {
    if (!reason) console.log('\nVoiding needs a reason: add --reason "why".')
    console.log('\nDry run only. Nothing was written.\n')
    process.exit(0)
  }
  if (!reason) fail('Voiding needs a reason: add --reason "why". Nothing was written.')
  const voided = await must(db.from('imports').update({ voided_at: new Date().toISOString(), void_reason: reason }).eq('id', target.id).is('voided_at', null).select('id'), 'Voiding').catch((error) =>
    fail(nothingWritten(error.message)),
  )
  // Nothing came back: someone voided it between the read above and now.
  if (!voided.length) fail('Someone else voided this import a moment ago, so this run changed nothing. See --list.')
  console.log(`\nVoided. Everything ${target.file_name} added has stopped counting. Nothing was deleted.\n`)
  process.exit(0)
}

// Import ------------------------------------------------------------------------

const filePath = resolve(process.env.INIT_CWD ?? process.cwd(), files[0])
let bytes
try {
  bytes = readFileSync(filePath)
} catch {
  fail(`Couldn’t read ${filePath}.`)
}

// Their column map, if they have one.
const mapPath = join(ROOT, 'import-maps', `${contributor}.json`)
let mapJson
if (existsSync(mapPath)) {
  try {
    mapJson = JSON.parse(readFileSync(mapPath, 'utf8'))
  } catch (error) {
    fail(`import-maps/${contributor}.json isn’t valid JSON: ${error.message}`)
  }
}
const map = parseColumnMap(mapJson, contributor)
if (typeof map === 'string') fail(`import-maps/${contributor}.json: ${map}`)

let grid
let sheetName = null
const extension = extname(filePath).toLowerCase()
if (extension === '.xlsx') {
  try {
    const book = await readXlsx(new Uint8Array(bytes), options['--sheet'] ?? map.sheet)
    grid = book.rows
    sheetName = book.sheet
  } catch (error) {
    fail(error instanceof XlsxError ? `${basename(filePath)}: ${error.message}` : `Couldn’t read ${basename(filePath)}: ${error.message}`)
  }
} else if (['.csv', '.tsv', '.txt'].includes(extension)) {
  let csvText
  // Excel's "Unicode Text" export is UTF-16 with a byte-order mark.
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null
  try {
    csvText = utf16 ? new TextDecoder(utf16).decode(bytes) : new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    console.warn(`${basename(filePath)} isn’t UTF-8, so it was read as Excel’s older Windows CSV. Check accented names.`)
    csvText = new TextDecoder('windows-1252').decode(bytes)
  }
  grid = parseCsv(csvText.replace(/^﻿/, ''), guessSeparator(csvText))
} else {
  fail(`${basename(filePath)}: the importer reads .xlsx and .csv files. Save it as one of those.`)
}

const asOf = options['--as-of'] ?? today
// A real calendar day: 2027-02-30 would otherwise roll over to March.
const realDay = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value
}
if (!realDay(asOf)) fail(`--as-of ${asOf} isn’t a date like 2027-03-31.`)
if (asOf > today) fail(`--as-of ${asOf} is after today (${today}), and nothing can count early.`)

const read = readRows(grid, map)
if (typeof read === 'string') fail(`${basename(filePath)}: ${read}`)

const fileSha256 = createHash('sha256').update(bytes).digest('hex')
const contentSha256 = createHash('sha256').update(contentKey(read.rows)).digest('hex')

console.log(`\nImport: ${basename(filePath)}${sheetName ? `, sheet “${sheetName}”` : ''}`)
console.log(`From: ${contributor}${map.label ? ` (${map.label})` : ''}${mapJson === undefined ? ', with the standard column names (no import-maps/' + contributor + '.json)' : ''}`)
console.log(`As of: ${asOf} (${PROGRAM_TIME_ZONE})`)
console.log(db ? `Project: ${new URL(url).host}` : 'Project: none (no .env), so this only checks the file')
console.log(apply ? 'APPLYING: the changes below will be written.' : 'DRY RUN: nothing will be written. Run again with --apply to make these changes.')
console.log(`\nHeaders on row ${read.headerLine}: ${read.columns.map((c) => `${c.header} → ${c.field}`).join(', ')}`)
if (read.ignored.length) console.log(`Not read (not columns it knows): ${read.ignored.join(', ')}`)
// A column that looks like a count but isn't one it knows would lose its
// numbers without a word, so it gets a warning of its own.
if (read.lookalikes.length) {
  show(
    `!! ${plural(read.lookalikes.length, 'column')} that look${read.lookalikes.length === 1 ? 's' : ''} like a count but ${read.lookalikes.length === 1 ? 'isn’t' : 'aren’t'} read. Rename to the template’s header, or add it to import-maps/${contributor}.json:`,
    read.lookalikes.map((name) => `!! “${name}”`),
    Infinity,
  )
}
show(`Left out (${read.skipped.length}):`, read.skipped, Infinity)
show(`Worth a look (${read.notes.length}):`, read.notes)

if (!db) {
  const totals = Object.fromEntries(KINDS.map((k) => [k, read.rows.reduce((sum, r) => sum + (r.amounts[k] ?? 0), 0)]))
  const met = read.rows.filter((r) => r.growth === true).length
  const notMet = read.rows.filter((r) => r.growth === false).length
  console.log(`\n${plural(read.rows.length, 'rep')} read.`)
  show('It adds:', KINDS.filter((k) => totals[k]).map((k) => `${KIND_NAMES[k].padEnd(20)} ${totals[k] > 0 ? '+' : ''}${totals[k]}`))
  if (met + notMet) console.log(`\nGrowth target: ${met} met, ${notMet} not met`)
  console.log('\nAdd SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to .env to see what changes in the database.\n')
  process.exit(0)
}

let state
try {
  state = await readState(read.rows.map((r) => r.email))
} catch (error) {
  fail(nothingWritten(error.message))
}
const plan = planImport(read, state, { contributor, fileName: basename(filePath), fileSha256, contentSha256, asOf, updateNames: Boolean(options['--update-names']) })

if (plan.alreadyImported) {
  const i = plan.alreadyImported
  fail(`This exact file was already imported on ${day(i.imported_at)} from ${i.contributor} (import ${i.id.slice(0, 8)}${i.voided_at ? ', since voided' : ''}). Importing it again would count it twice, so nothing was written.`)
}

show(`Left out (${plan.skipped.length}):`, plan.skipped, Infinity)
console.log(`\nReps: ${plan.newReps.length} new, ${plan.changedReps.length} with a new team or name, ${plural(plan.payload.row_count, 'row')} in all`)
show('New reps:', plan.newReps.map((r) => `+ ${r.email}  ${r.name}${r.team ? `  (${r.team})` : ''}`))
// A new rep with the same name as someone already on file is usually the
// same person under a mistyped email. Caught here, before it goes in: once a
// rep is added their passport address is theirs for good, so a voided typo
// would leave the real rep at jo-smith-2.
if (plan.newReps.length) {
  let everyone = []
  try {
    everyone = await all(() => db.from('rep_details').select('rep_id, name').order('rep_id'), 'Reading names')
  } catch (error) {
    fail(nothingWritten(error.message))
  }
  const key = (name) => String(name).toLowerCase().replace(/\s+/g, ' ').trim()
  const onFile = new Map()
  for (const r of everyone) onFile.set(key(r.name), [...(onFile.get(key(r.name)) ?? []), r.rep_id])
  const clashes = plan.newReps.filter((r) => onFile.has(key(r.name)))
  if (clashes.length) {
    const ids = [...new Set(clashes.flatMap((r) => onFile.get(key(r.name))))]
    const emailOf = new Map()
    for (const part of chunks(ids)) {
      for (const r of await all(() => db.from('reps').select('id, email').in('id', part).order('id'), 'Reading reps').catch((error) => fail(nothingWritten(error.message)))) emailOf.set(r.id, r.email)
    }
    show(
      `!! ${plural(clashes.length, 'new rep')} with the same name as someone already on file. If an email is mistyped, fix it in the file before --apply:`,
      clashes.map((r) => `!! + ${r.email}  ${r.name}: the same name as ${onFile.get(key(r.name)).map((id) => emailOf.get(id)).join(', ')}`),
      Infinity,
    )
  }
}

// Reps the database has, but only from files that were since voided: they're
// off the passport, and this file puts them back on it.
const unlisted = new Map(state.reps.filter((r) => !r.listed).map((r) => [r.email, r]))
show(
  'Back on the passport (only voided files had them):',
  plan.payload.reps.filter((r) => unlisted.has(r.email)).map((r) => `+ ${r.email}  ${unlisted.get(r.email).name}`),
)
show(
  'Rep changes:',
  plan.changedReps.map((c) => `~ ${c.email}  ${Object.keys(c.set).map((f) => `${f}: ${c.was[f] ?? '(blank)'} → ${c.set[f]}`).join(', ')}`),
)
if (plan.nameDifferences.length) {
  show(`Names that differ from the ones on record, left as they are (add --update-names to use the file’s):`, plan.nameDifferences.map((d) => `${d.email}  “${d.database}” on record, “${d.file}” in the file`))
}
show('It adds:', KINDS.filter((k) => plan.totals[k]).map((k) => `${KIND_NAMES[k].padEnd(20)} ${plan.totals[k] > 0 ? '+' : ''}${plan.totals[k]}`))
show(`Counts that change (${plan.counts.length}):`, plan.counts.map(describeChanges))
warnBelowZero(plan.belowZero)
const already = plan.once.filter((o) => o.note === 'already')
const still = plan.once.filter((o) => o.note === 'still')
show(`Already had it, from another file, so it still counts once (${already.length}):`, already.map((o) => `${o.email}  ${KIND_NAMES[o.kind]}`))
show(
  `!! ${plural(still.length, '-1')} that take${still.length === 1 ? 's' : ''} nothing away: more than one file said yes. Void the wrong file instead:`,
  still.map((o) => `!! ${o.email}  ${KIND_NAMES[o.kind]}`),
  Infinity,
)
const counted = plan.growth.filter((g) => g.counts)
const tooOld = plan.growth.filter((g) => !g.counts)
show('Growth-target results:', counted.map((g) => `${g.was === null ? '+' : '~'} ${g.email}  ${g.was === null ? '' : `${metWord(g.was)} → `}${metWord(g.met)}`))
if (tooOld.length) show(`Growth-target results older than the one on record, kept but not counted (${tooOld.length}):`, tooOld.map((g) => `${g.email}  ${metWord(g.met)}`))
// Every rep losing the target is listed, however long the list: these are
// the changes that hurt, and the list above can stop at 25.
const takenAway = counted.filter((g) => g.was === true && !g.met)
if (takenAway.length) {
  console.log(`\n!! ${plural(takenAway.length, 'rep')} had the growth target and this file says not met, so --apply takes it away (the latest report counts). Check each one:`)
  show('!! Growth targets this file takes away:', takenAway.map((g) => `!! ${g.email}  met → not met`), Infinity)
}
if (plan.repeatOf) {
  const i = plan.repeatOf
  console.log(`\n!! These numbers match ${i.file_name}, imported on ${day(i.imported_at)} from ${i.contributor} (import ${i.id.slice(0, 8)}). If it's the same file saved again, importing it would count everything twice.`)
  console.log(`!! If it really is new, run again with --allow-repeat.`)
}

if (planIsEmpty(plan)) {
  console.log('\nNothing in this file changes the database. Nothing to do.\n')
  process.exit(0)
}
if (!apply) {
  console.log('\nDry run only. Nothing was written. Check the above, then run again with --apply.\n')
  process.exit(0)
}
if (plan.repeatOf && !options['--allow-repeat']) fail('Not imported: these numbers match an earlier file (see above). Add --allow-repeat if it really is new. Nothing was written.')
if (read.lookalikes.length && !options['--allow-unread']) {
  fail(`Not imported: ${read.lookalikes.map((name) => `“${name}”`).join(', ')} ${read.lookalikes.length === 1 ? 'looks like a count' : 'look like counts'} it would leave out (see above). Add ${read.lookalikes.length === 1 ? 'it' : 'them'} to import-maps/${contributor}.json, or add --allow-unread to import without ${read.lookalikes.length === 1 ? 'it' : 'them'}. Nothing was written.`)
}

// Writing (only with --apply) ---------------------------------------------------------
// One call, one transaction: the whole file goes in, or none of it does.

let result
try {
  result = await must(db.rpc('record_import', { payload: plan.payload }), 'Importing')
} catch (error) {
  fail(nothingWritten(error.message))
}
console.log(
  `\nDone: import ${String(result.import_id).slice(0, 8)}. ${plural(result.reps_added, 'rep')} added, ${result.reps_updated} updated, ${plural(result.contributions, 'number')} and ${plural(result.growth_reports, 'growth-target result')} recorded. Nothing was deleted.\n`,
)
