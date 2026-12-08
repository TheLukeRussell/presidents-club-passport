// The thinking behind scripts/import-passport.js, kept apart from the
// script so it can be tested without a database: read a contributor's
// spreadsheet into one clean row per rep, then compare it with what
// Supabase already has and say exactly what importing it would change. The
// script does the reading of files, the printing and (only with --apply)
// the writing, through record_import() in one transaction.
//
// Every file has one row per rep and only says what's new since that
// contributor's last file: "+2 supplier fairs", "Club Express Fall: Yes".
// Importing it adds to each rep's tally. The supplier growth target is
// different: a met or not met result, and the latest report counts.
//
// Each contributor keeps their own template. Their column map (in
// import-maps/, named after them) says which of their columns hold which
// numbers; anything it doesn't name is read by the standard column names
// below, which the template in templates/ uses.
//
// Imports carry .ts extensions so the Node script can load this directly.

import { clubExpress, TEAMS } from '../config.ts'
import { isUnreadable, type Cell } from './xlsx.ts'

// The kinds of count a file can add to. The same names as the
// contributions.kind column in Supabase.
export const KINDS = ['in_person_training', 'virtual_training', 'supplier_fair', 'hub_training', 'club_express_fall', 'club_express_spring', 'quota'] as const
export type Kind = (typeof KINDS)[number]

// Had or not: a session, or the quota. A file says 1 (yes), 0 or -1 (a
// correction taking one back).
export const ONCE: readonly Kind[] = ['club_express_fall', 'club_express_spring', 'quota']

export const KIND_NAMES: Record<Kind, string> = {
  in_person_training: 'In-person trainings',
  virtual_training: 'Virtual trainings',
  supplier_fair: 'Supplier fairs',
  hub_training: 'Hub courses',
  club_express_fall: 'Club Express Fall',
  club_express_spring: 'Club Express Spring',
  quota: 'Quota',
}

export type Field = 'email' | 'first_name' | 'last_name' | 'name' | 'team' | Kind | 'growth_target'

// The standard column names, and the usual ways of writing them. Matching
// ignores case, spaces and punctuation, so "In-person trainings",
// "in person trainings" and "IN_PERSON_TRAININGS" are all the same. A name
// followed by a number ("Supplier fair 1", "Supplier fair 2") is the same
// column again, and they're added together.
export const STANDARD_COLUMNS: Record<Field, string[]> = {
  email: ['Email', 'Email address', 'Rep email', 'E-mail'],
  first_name: ['First name', 'First', 'Given name'],
  last_name: ['Last name', 'Last', 'Surname', 'Family name'],
  name: ['Name', 'Rep name', 'Full name', 'Rep'],
  team: ['Team', 'Business unit', 'BU'],
  in_person_training: ['In-person trainings', 'In-person training', 'Trainings in person', 'Supplier trainings in person'],
  virtual_training: ['Virtual trainings', 'Virtual training', 'Online trainings', 'Trainings virtual'],
  supplier_fair: ['Supplier fairs', 'Supplier fair', 'Fairs', 'Fair'],
  hub_training: ['Hub courses', 'Hub course', 'Hub trainings', 'Hub training'],
  club_express_fall: ['Club Express Fall', 'Fall Club Express', 'CE Fall'],
  club_express_spring: ['Club Express Spring', 'Spring Club Express', 'CE Spring'],
  quota: ['Quota', 'Sales growth quota', 'Quota hit', 'Quota met'],
  growth_target: ['Growth target', 'Supplier growth target', 'Growth target met', 'Supplier growth'],
}

const FIELDS = Object.keys(STANDARD_COLUMNS) as Field[]

// A contributor's column map: import-maps/<contributor>.json.
export interface ColumnMap {
  contributor: string // the name it's imported under: --from fairs-team
  label?: string // who it is, for the dry run: "Fairs team (Q3 file)"
  sheet?: string // the sheet to read, if not the first
  // Their own header names for any field, on top of the standard ones.
  columns: Partial<Record<Field, string[]>>
}

// The contributor's name, as the imports table stores it: lowercase words
// joined by hyphens. It's also the map's file name.
export const CONTRIBUTOR = /^[a-z0-9]+(-[a-z0-9]+)*$/

// Checks a map read from JSON, so a typo in one fails with a reason instead
// of quietly matching nothing.
export function parseColumnMap(value: unknown, contributor: string): ColumnMap | string {
  if (!CONTRIBUTOR.test(contributor)) return `“${contributor}” isn’t a contributor name: use lowercase words joined by hyphens, like fairs-team.`
  if (value === undefined) return { contributor, columns: {} }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'The column map should be a JSON object.'
  const raw = value as Record<string, unknown>
  for (const key of Object.keys(raw)) {
    if (!['label', 'sheet', 'columns', '$comment'].includes(key)) return `The column map has “${key}”, which it doesn’t know. It takes label, sheet and columns.`
  }
  const columns: Partial<Record<Field, string[]>> = {}
  const given = raw.columns ?? {}
  if (typeof given !== 'object' || Array.isArray(given)) return 'The column map’s “columns” should be an object, like { "supplier_fair": ["Fairs attended"] }.'
  for (const [field, names] of Object.entries(given as Record<string, unknown>)) {
    if (!FIELDS.includes(field as Field)) return `The column map names “${field}”, which isn’t a column it knows. It knows: ${FIELDS.join(', ')}.`
    const list = typeof names === 'string' ? [names] : names
    if (!Array.isArray(list) || !list.every((n) => typeof n === 'string' && n.trim())) return `The column map’s “${field}” should be a header name or a list of them.`
    columns[field as Field] = list as string[]
  }
  if (raw.label !== undefined && typeof raw.label !== 'string') return 'The column map’s “label” should be text.'
  if (raw.sheet !== undefined && typeof raw.sheet !== 'string') return 'The column map’s “sheet” should be the sheet’s name.'
  return { contributor, label: raw.label as string | undefined, sheet: raw.sheet as string | undefined, columns }
}

const squash = (value: unknown) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

// Which field a header is, if any: one of the map's own names first, then
// the standard ones. A name plus a short number ("Supplier fair 2") counts.
export function fieldFor(header: Cell, map: ColumnMap): Field | null {
  const key = squash(header)
  if (!key) return null
  const matches = (names: string[] | undefined) =>
    names?.some((name) => {
      const n = squash(name)
      return key === n || (key.startsWith(n) && /^\d{1,2}$/.test(key.slice(n.length)))
    })
  return FIELDS.find((f) => matches(map.columns[f])) ?? FIELDS.find((f) => matches(STANDARD_COLUMNS[f])) ?? null
}

// One rep's row, read and checked.
export interface RepRow {
  line: number // the spreadsheet's row number, as Excel shows it
  email: string
  name: string | null // "First Last", or null if the file has none
  team: string | null // one of TEAMS, or null if the file has none
  amounts: Partial<Record<Kind, number>> // what's new, only kinds that aren't 0
  growth: boolean | null // met, not met, or not in this file
}

export interface ReadResult {
  rows: RepRow[]
  skipped: string[] // rows left out, with why
  notes: string[] // kept, but worth a look
  headerLine: number // the row the headers were on
  columns: { header: string; field: Field }[] // what was matched
  ignored: string[] // headers it didn't recognise
  lookalikes: string[] // of those, the ones that look like a count it should have read
}

export const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

const YES = /^(yes|y|x|✓|✔|true|done|attended)$/
const NO = /^(no|n|false|-|—|–|none)$/

// One count cell: blank is 0; a whole number is itself (negative for a
// correction, with a plain or a typographic minus); "2.0" is 2; Yes, Y, X or
// a tick is 1; No or a dash is 0.
export function parseCount(value: Cell): number | string {
  if (value === null || value === '') return 0
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'number') return Number.isInteger(value) ? value : `${value} isn’t a whole number`
  const word = value.trim().toLowerCase().replace(/^[−–](?=\d)/, '-')
  if (word === '') return 0
  if (/^[+-]?\d+(\.0+)?$/.test(word)) return Math.trunc(Number(word))
  if (YES.test(word)) return 1
  if (NO.test(word)) return 0
  return `“${value.trim()}” isn’t a number or a yes`
}

// The growth target: Met or Not met (and the usual yes/no words). Blank
// means this file doesn't report it, which isn't the same as not met, and so
// does a placeholder like "-", "N/A" or "TBD".
export function parseMet(value: Cell): boolean | null | string {
  if (value === null || value === '') return null
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value === 1 ? true : value === 0 ? false : `${value} isn’t met or not met`
  const word = value.trim().toLowerCase().replace(/\s+/g, ' ')
  if (word === '') return null
  if (/^(-|—|–|n\/a|na|tbd|tbc|pending|not yet|not reported)$/.test(word)) return null
  if (/^(met|yes|y|true|1|x|✓|✔|hit|achieved)$/.test(word)) return true
  if (/^(not met|no|n|false|0|missed|not hit|not achieved)$/.test(word)) return false
  return `“${value.trim()}” isn’t Met or Not met`
}

// The team, spelled the way the standings filter spells it.
export function parseTeam(value: Cell): string | null | { unknown: string } {
  const given = String(value ?? '').trim()
  if (!given) return null
  return TEAMS.find((t) => t.toLowerCase() === given.toLowerCase()) ?? { unknown: given }
}

const tidyName = (value: Cell) => String(value ?? '').replace(/\s+/g, ' ').trim()

// Reads a sheet's rows. The header row is the first of the top 20 rows with
// an email column, so a title or a note above it is fine. Each row after it
// with an email is a rep; a fully blank row is skipped quietly.
export function readRows(grid: readonly (readonly Cell[])[], map: ColumnMap): ReadResult | string {
  const top = grid.slice(0, 20)
  const headerIndex = top.findIndex((row) => row.some((cell) => fieldFor(cell, map) === 'email'))
  if (headerIndex < 0) return 'No email column in the first 20 rows. Every file needs one (“Email”), or a column map that says which column it is.'
  const header = grid[headerIndex]
  const columns: { header: string; field: Field; index: number }[] = []
  const ignored: string[] = []
  header.forEach((cell, index) => {
    const name = String(cell ?? '').trim()
    if (!name) return
    const field = fieldFor(cell, map)
    if (field) columns.push({ header: name, field, index })
    else ignored.push(name)
  })
  const at = (field: Field) => columns.filter((c) => c.field === field).map((c) => c.index)
  for (const single of ['email', 'first_name', 'last_name', 'name', 'team', 'growth_target'] as const) {
    if (at(single).length > 1) {
      return `More than one column reads as ${single.replace('_', ' ')}: ${columns.filter((c) => c.field === single).map((c) => `“${c.header}”`).join(' and ')}. Rename one, or say which in the column map.`
    }
  }
  // Numbered columns of a count ("Supplier fair 1", "Supplier fair 2") are
  // added up. Anything else that reads as the same count would be added in
  // too: a "Supplier fairs" total beside its numbered parts would count
  // every fair twice. So the whole file is refused until it's clear.
  const numbered = (name: string) => /\d{1,2}$/.test(squash(name))
  for (const kind of KINDS) {
    const mine = columns.filter((c) => c.field === kind)
    if (mine.length > 1 && !mine.every((c) => numbered(c.header))) {
      return `${mine.map((c) => `“${c.header}”`).join(', ')} all read as ${KIND_NAMES[kind]}, and they'd be added together. If one is the total of the others, leave it out of the file; otherwise rename them, or say which in the column map.`
    }
  }
  // Headers it doesn't read that look like they hold a count ("Quota (Y/N)",
  // "# of supplier fairs"): their numbers would be lost without a word, so
  // they're called out for the dry run.
  const hints = ['training', 'fair', 'hub', 'course', 'clubexpress', 'quota', 'growth', 'virtual', 'inperson', 'email']
  const lookalikes = ignored.filter((name) => hints.some((hint) => squash(name).includes(hint)))

  const rows: RepRow[] = []
  const skipped: string[] = []
  const notes: string[] = []
  const seen = new Map<string, number>()
  const cell = (row: readonly Cell[], index: number | undefined): Cell => (index === undefined ? null : (row[index] ?? null))

  for (let i = headerIndex + 1; i < grid.length; i++) {
    const row = grid[i]
    const line = i + 1
    if (row.every((c) => c === null || String(c).trim() === '')) continue
    // A cell the reader couldn't get a value from (#N/A, or a formula saved
    // without its result) in any column it reads: the whole row is left out
    // and says why, rather than counting it as blank.
    const unreadable = columns.filter((c) => isUnreadable(row[c.index]))
    if (unreadable.length) {
      const emailCell = cell(row, at('email')[0])
      const who = emailCell !== null && !isUnreadable(emailCell) && String(emailCell).trim() ? ` (${String(emailCell).trim().toLowerCase()})` : ''
      const why = unreadable.map((c) => `${c.header}: ${(row[c.index] as { reason: string }).reason}`).join('; ')
      skipped.push(`Row ${line}${who}: ${why}. Nothing from this row was read.`)
      continue
    }
    const email = String(cell(row, at('email')[0]) ?? '').trim().toLowerCase()
    if (!email) {
      skipped.push(`Row ${line}: no email`)
      continue
    }
    if (!EMAIL.test(email)) {
      skipped.push(`Row ${line}: “${email}” isn’t an email address it can use`)
      continue
    }
    const earlier = seen.get(email)
    if (earlier !== undefined) {
      skipped.push(`Row ${line}: ${email} is already on row ${earlier}, so this row is left out. One row per rep in a file.`)
      continue
    }

    const problems: string[] = []
    const amounts: Partial<Record<Kind, number>> = {}
    for (const kind of KINDS) {
      let total = 0
      for (const index of at(kind)) {
        const value = parseCount(cell(row, index))
        if (typeof value === 'string') problems.push(`${KIND_NAMES[kind]}: ${value}`)
        else total += value
      }
      if (ONCE.includes(kind) && Math.abs(total) > 1) problems.push(`${KIND_NAMES[kind]} is ${total}, but it’s one at most (or -1 to take one back)`)
      else if (Math.abs(total) > 50) problems.push(`${KIND_NAMES[kind]} is ${total}, more than any one file should add`)
      if (total !== 0) amounts[kind] = total
    }
    const met = parseMet(cell(row, at('growth_target')[0]))
    if (typeof met === 'string') problems.push(`Growth target: ${met}`)
    if (problems.length) {
      skipped.push(`Row ${line} (${email}): ${problems.join('; ')}. Nothing from this row was read.`)
      continue
    }

    const name = tidyName(cell(row, at('name')[0])) || [tidyName(cell(row, at('first_name')[0])), tidyName(cell(row, at('last_name')[0]))].filter(Boolean).join(' ')
    const team = parseTeam(cell(row, at('team')[0]))
    if (team && typeof team === 'object') notes.push(`Row ${line}: team “${team.unknown}” isn’t one of ${TEAMS.join(', ')}, so it’s left as it is`)
    seen.set(email, line)
    rows.push({ line, email, name: name || null, team: typeof team === 'string' ? team : null, amounts, growth: met as boolean | null })
  }
  return {
    rows,
    skipped,
    notes,
    headerLine: headerIndex + 1,
    columns: columns.map(({ header: h, field }) => ({ header: h, field })),
    ignored,
    lookalikes,
  }
}

// What the file says, rep by rep, as text: the same numbers give the same
// text whatever order the rows are in or how the file was saved. The script
// fingerprints it to spot a file that's been sent before.
export function contentKey(rows: readonly RepRow[]): string {
  // Plain code-point order, not localeCompare: the fingerprint has to come
  // out the same on every computer, whatever its language settings.
  return [...rows]
    .sort((a, b) => (a.email < b.email ? -1 : a.email > b.email ? 1 : 0))
    .map((r) => [r.email, ...KINDS.map((k) => r.amounts[k] ?? 0), r.growth === null ? '' : String(r.growth)].join('|'))
    .join('\n')
}

// What Supabase has now, for the reps in the file and for the files before.
export interface CurrentState {
  reps: { email: string; name: string; team: string | null }[]
  // Each rep's raw sums by kind from files that aren't voided: what the
  // contributions add up to before the tally keeps them at zero or above
  // (and sessions and the quota at one). Working from these, the dry run's
  // "before → after" is exactly what the database will show.
  sums: { email: string; sums: Record<Kind, number> }[]
  growth: { email: string; met: boolean; reported_on: string }[]
  imports: { id: string; contributor: string; file_name: string; file_sha256: string; content_sha256: string; as_of: string; imported_at: string; voided_at: string | null }[]
}

export interface ImportMeta {
  contributor: string
  fileName: string
  fileSha256: string
  contentSha256: string
  asOf: string // YYYY-MM-DD
  updateNames: boolean
}

export interface RepChange {
  email: string
  set: { name?: string; team?: string }
  was: { name?: string; team?: string | null }
}

export interface CountChange {
  email: string
  name: string
  changes: { kind: Kind; before: number; after: number }[]
}

// A rep whose total for a kind would end up below zero underneath. The
// passport shows 0, but the shortfall stays: the next +1 for that kind only
// brings it back up, and doesn't show. Usually it means a correction (a
// negative amount) took away more than was there, or the file a correction
// was correcting has been voided.
export interface BelowZero {
  email: string
  kind: Kind
  total: number // the raw sum after the change: -1, -2…
}

// Club Express sessions and the quota count once. A second file saying yes
// is kept (if the first is voided, the second still counts), but then a
// later -1 only takes one of the two away and the passport doesn't change.
export interface OnceNote {
  email: string
  kind: Kind
  note: 'already' | 'still' // already had it / a -1 that leaves it
}

export interface GrowthChange {
  email: string
  met: boolean
  was: boolean | null
  counts: boolean // false when a later report is already in, so this one won't count
}

export interface Plan {
  newReps: { email: string; name: string; team: string | null }[]
  changedReps: RepChange[]
  nameDifferences: { email: string; file: string; database: string }[] // left alone unless --update-names
  counts: CountChange[]
  belowZero: BelowZero[] // shortfalls this file would leave
  once: OnceNote[] // sessions and the quota given twice, or a -1 that takes nothing away
  totals: Record<Kind, number> // what the file adds, by kind
  growth: GrowthChange[]
  skipped: string[] // rows the plan had to leave out
  alreadyImported: CurrentState['imports'][number] | null // the same file, refused
  repeatOf: CurrentState['imports'][number] | null // the same numbers, warned about
  payload: RecordImportPayload
}

// What record_import() in Supabase takes.
export interface RecordImportPayload {
  contributor: string
  file_name: string
  file_sha256: string
  content_sha256: string
  as_of: string
  row_count: number
  reps: { email: string; name: string | null; team: string | null }[]
  contributions: { email: string; kind: Kind; amount: number }[]
  growth: { email: string; met: boolean }[]
}

const clamp = (kind: Kind, value: number) => (ONCE.includes(kind) ? Math.min(Math.max(value, 0), 1) : Math.max(value, 0))
const empty = () => Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<Kind, number>

export function planImport(read: ReadResult, current: CurrentState, meta: ImportMeta): Plan {
  const skipped: string[] = []
  const repsByEmail = new Map(current.reps.map((r) => [r.email, r]))
  const sumsByEmail = new Map(current.sums.map((c) => [c.email, c.sums]))
  const growthByEmail = new Map(current.growth.map((g) => [g.email, g]))

  // Club Express can't be credited before its day, and the database refuses
  // any amount for it in an earlier file, a -1 included. So say so here, row
  // by row, before anything is sent.
  const fall = clubExpress('fall')
  const spring = clubExpress('spring')
  const rows = read.rows.filter((row) => {
    const early: string[] = []
    if ((row.amounts.club_express_spring ?? 0) !== 0 && meta.asOf < spring.date) early.push(`Club Express Spring is on ${spring.date}`)
    if ((row.amounts.club_express_fall ?? 0) !== 0 && meta.asOf < fall.date) early.push(`Club Express Fall is on ${fall.date}`)
    if (early.length) {
      skipped.push(`Row ${row.line} (${row.email}): ${early.join(' and ')}, after this file’s date (${meta.asOf}). Nothing from this row was read.`)
      return false
    }
    // A rep new to the database has to come with a name.
    if (!repsByEmail.has(row.email) && !row.name) {
      skipped.push(`Row ${row.line} (${row.email}): a new rep with no name, so this row is left out. Add first and last name.`)
      return false
    }
    return true
  })

  const newReps: Plan['newReps'] = []
  const changedReps: RepChange[] = []
  const nameDifferences: Plan['nameDifferences'] = []
  const payloadReps: RecordImportPayload['reps'] = []
  for (const row of rows) {
    const known = repsByEmail.get(row.email)
    if (!known) {
      newReps.push({ email: row.email, name: row.name!, team: row.team })
      payloadReps.push({ email: row.email, name: row.name, team: row.team })
      continue
    }
    const set: RepChange['set'] = {}
    const was: RepChange['was'] = {}
    if (row.team && row.team !== known.team) {
      set.team = row.team
      was.team = known.team
    }
    if (row.name && row.name !== known.name) {
      if (meta.updateNames) {
        set.name = row.name
        was.name = known.name
      } else nameDifferences.push({ email: row.email, file: row.name, database: known.name })
    }
    if (Object.keys(set).length) changedReps.push({ email: row.email, set, was })
    payloadReps.push({ email: row.email, name: set.name ?? null, team: set.team ?? null })
  }

  const totals = empty()
  const counts: CountChange[] = []
  const belowZero: BelowZero[] = []
  const once: OnceNote[] = []
  const contributions: RecordImportPayload['contributions'] = []
  for (const row of rows) {
    const raw = sumsByEmail.get(row.email) ?? empty()
    const changes: CountChange['changes'] = []
    for (const kind of KINDS) {
      const amount = row.amounts[kind]
      if (!amount) continue
      totals[kind] += amount
      contributions.push({ email: row.email, kind, amount })
      const before = clamp(kind, raw[kind])
      const after = clamp(kind, raw[kind] + amount)
      if (after !== before) changes.push({ kind, before, after })
      if (raw[kind] + amount < 0) belowZero.push({ email: row.email, kind, total: raw[kind] + amount })
      if (ONCE.includes(kind) && amount > 0 && raw[kind] >= 1) once.push({ email: row.email, kind, note: 'already' })
      if (ONCE.includes(kind) && amount < 0 && raw[kind] + amount >= 1) once.push({ email: row.email, kind, note: 'still' })
    }
    if (changes.length) counts.push({ email: row.email, name: row.name ?? repsByEmail.get(row.email)?.name ?? row.email, changes })
  }

  const growth: GrowthChange[] = []
  const payloadGrowth: RecordImportPayload['growth'] = []
  for (const row of rows) {
    if (row.growth === null) continue
    payloadGrowth.push({ email: row.email, met: row.growth })
    const stored = growthByEmail.get(row.email)
    // The latest report day counts; on the same day, the later import.
    const counted = !stored || meta.asOf >= stored.reported_on
    if (stored && stored.met === row.growth && counted) continue
    growth.push({ email: row.email, met: row.growth, was: stored ? stored.met : null, counts: counted })
  }

  const live = current.imports.filter((i) => !i.voided_at)
  return {
    newReps,
    changedReps,
    nameDifferences,
    counts,
    belowZero,
    once,
    totals,
    growth,
    skipped,
    alreadyImported: current.imports.find((i) => i.file_sha256 === meta.fileSha256) ?? null,
    repeatOf: live.find((i) => i.content_sha256 === meta.contentSha256) ?? null,
    payload: {
      contributor: meta.contributor,
      file_name: meta.fileName,
      file_sha256: meta.fileSha256,
      content_sha256: meta.contentSha256,
      as_of: meta.asOf,
      row_count: rows.length,
      reps: payloadReps,
      contributions,
      growth: payloadGrowth,
    },
  }
}

// Nothing to write: no new or changed rep, no number, no growth result.
export const planIsEmpty = (plan: Plan) =>
  !plan.newReps.length && !plan.changedReps.length && !plan.payload.contributions.length && !plan.payload.growth.length

// What voiding an import would take out of each rep's counts: the raw sums
// without that file's amounts, kept at zero or above the way the tally
// keeps them. So if two files both said "Quota: yes", voiding one leaves it.
// It also lists any total that would go below zero: a later file's -1 that
// was correcting this one is still there once this one stops counting.
export function planVoid(
  contributions: { email: string; name: string; kind: Kind; amount: number }[],
  current: CurrentState['sums'],
): { counts: CountChange[]; belowZero: BelowZero[] } {
  const sumsByEmail = new Map(current.map((c) => [c.email, c.sums]))
  const byRep = new Map<string, CountChange>()
  const belowZero: BelowZero[] = []
  for (const c of contributions) {
    const raw = sumsByEmail.get(c.email) ?? empty()
    const before = clamp(c.kind, raw[c.kind])
    const after = clamp(c.kind, raw[c.kind] - c.amount)
    if (raw[c.kind] - c.amount < 0) belowZero.push({ email: c.email, kind: c.kind, total: raw[c.kind] - c.amount })
    if (after === before) continue
    const entry = byRep.get(c.email) ?? { email: c.email, name: c.name, changes: [] }
    entry.changes.push({ kind: c.kind, before, after })
    byRep.set(c.email, entry)
  }
  return { counts: [...byRep.values()], belowZero }
}
