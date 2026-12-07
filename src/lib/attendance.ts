// The thinking behind scripts/import-attendance.js, kept apart from the
// script so it can be tested without a database: read an attendance CSV
// into clean rows, then compare them with what Supabase already has and say
// exactly what an import would add or change. The script does the reading,
// the printing and (only with --apply) the writing.
//
// An import never deletes and never blanks a field. It adds reps,
// activities and stamps that aren't there yet, and updates a rep's name,
// team or company when the CSV has a different non-blank value.
//
// A supplier growth-target row is different: it's a yes or no from an
// outside report, not a stamp for an event. It needs a met column, and the
// latest report wins: the one with the latest date, and on the same day the
// later file. So a row that says not met takes the target away from a rep
// who had it. That's an update, never a delete. An older report than the
// one already in is left out, so re-running last month's file can't undo a
// correction.
//
// Imports carry .ts extensions so the Node script can load this directly.

import { EXPIRY_DATE, FISCAL_YEAR, ISSUE_DATE, TEAMS, type Activity } from '../config.ts'
import { activityFor, activityKey, type ActivityRow, type ActivityType } from '../data/activity-types.ts'
import type { TrainingFormat } from '../data/types.ts'
import { parseActivity, parseDate, parseFormat, tableToRecords, toRepRow, toStampRow } from './sheet.ts'

// Who a row is about. Every usable row has one.
export interface RepFields {
  line: number // the CSV row it came from, header is row 1
  email: string
  name: string
  team: string | null
  company: string | null
}

// One usable CSV row: who, and what they earned a stamp for.
export interface AttendanceRow extends RepFields {
  activity: ActivityRow
  earned_at: string // YYYY-MM-DD
}

// One supplier growth-target result: who, and whether they met it.
export interface GrowthRow extends RepFields {
  met: boolean
  reported_on: string // YYYY-MM-DD: the row's date, or the day of the import
}

export interface ReadResult {
  rows: AttendanceRow[]
  growth: GrowthRow[]
  skipped: string[] // rows left out, with why
  notes: string[] // kept, but worth a look
  // Rows whose type was worked out from the title, and trainings stored as
  // virtual because nothing said in person. Both get a note each; the
  // script also puts the counts up front, since neither can be undone by
  // importing again.
  inferred: number
  virtualByDefault: number
}

// Column spellings beyond the ones lib/sheet.ts already knows ("type" and
// "title" read as activity and event there). "Activity title" is what the
// brief's CSV calls the event.
const EXTRA_HEADERS: Record<string, string> = {
  activity_title: 'event',
  activity_name: 'event',
  event_title: 'event',
  activity_type: 'activity',
  stamp_type: 'activity',
  company_name: 'company',
  rep_company: 'company',
  target_met: 'met',
  growth_target_met: 'met',
  achieved: 'met',
  attained: 'met',
  hit_target: 'met',
  result: 'met',
}

// A growth-target result as people write it. Anything else is left out
// rather than guessed: a blank is not a no.
export function parseMet(value: unknown): boolean | null {
  const word = String(value ?? '').trim().toLowerCase()
  if (/^(true|yes|y|1|met|achieved|attained|hit)$/.test(word)) return true
  if (/^(false|no|n|0|not met|missed|not achieved|not attained)$/.test(word)) return false
  return null
}

const text = (value: unknown) => String(value ?? '').trim()

// An email the reps table will take and a person can actually have, so a
// typo is left out here instead of becoming a rep. Plain ASCII letters,
// digits and the usual symbols, one @, and a domain of letters, digits and
// hyphens with a dot in it.
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

// With no type column, the title is the only clue, so only clear words count,
// as whole words: "Fairfield partner training" isn't a fair and "GitHub
// basics" isn't a Hub course. The quota and the growth target are never
// guessed: each has to say so in the type column.
const TITLE_WORDS: [Exclude<Activity, 'quota'>, RegExp][] = [
  ['club', /\bclub express\b/i],
  ['hub', /\bhub\b/i],
  ['fair', /\bfair\b/i],
  ['training', /\b(training|workshop|session)\b/i],
]
const typeFromTitle = (title: string) => TITLE_WORDS.find(([, words]) => words.test(title))?.[0] ?? null

// The type that marks a supplier growth-target result: growth_target,
// "Growth target", "Supplier growth target", or any other spelling
// lib/sheet.ts reads as the growth target ("Supplier growth", "Growth
// targets", "Growth target met"). Checked before the stamp types, for two
// reasons: plain "growth" (as in sales growth) means the quota, and a growth
// spelling that slipped through to the stamp path would come back from
// toStampRow as a quota stamp, which no later import can take back.
const GROWTH_TYPE = /^(supplier[\s_-]*)?growth[\s_-]*target$/i
const isGrowthType = (typed: string) => typed !== '' && (GROWTH_TYPE.test(typed) || parseActivity(typed) === 'growth')

// The database's two training types already say in person or virtual.
function formatFromType(typed: string): TrainingFormat | '' {
  const key = typed.toLowerCase().replace(/[^a-z]+/g, '_')
  if (key === 'in_person_training') return 'in person'
  if (key === 'virtual_training') return 'virtual'
  return parseActivity(typed) === 'training' ? parseFormat(typed) : ''
}

// The same squash the passport uses for Club Express, so "Fall supplier fair"
// and "Fall Supplier Fair" are one event.
const squash = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '')
// Two activities are the same event if type and day match and the titles
// only differ in case, spacing or punctuation.
export const looseKey = (a: Pick<ActivityRow, 'type' | 'title' | 'event_date'>) => `${a.type}|${squash(a.title)}|${a.event_date ?? ''}`

export function readAttendance(grid: readonly (readonly unknown[])[], today: string): ReadResult {
  const skipped: string[] = []
  const notes: string[] = []
  const rows: AttendanceRow[] = []
  const growth: GrowthRow[] = []
  // The growth-target row used for each email so far: the latest reported,
  // and the first of those on the same day.
  const seenGrowth = new Map<string, GrowthRow>()
  let inferred = 0
  let virtualByDefault = 0
  const records = tableToRecords(grid).map((raw) => {
    const out: Record<string, unknown> = { ...raw }
    for (const [from, to] of Object.entries(EXTRA_HEADERS)) {
      if (from in out && !text(out[to])) out[to] = out[from]
    }
    return out
  })

  // The rep fields settled so far, by email (see settleRep at the end).
  const firstRep = new Map<string, { line: number; name: string; team: string | null; company: string | null }>()
  // One stamp per rep per activity, like the table.
  const seenStamp = new Map<string, number>()
  // The first spelling of an event wins, so a typo'd capital doesn't make two.
  const spelling = new Map<string, { activity: ActivityRow; line: number }>()

  for (const raw of records) {
    const line = raw._row as number
    const at = `Row ${line}`

    const rep = toRepRow(raw)
    if (typeof rep === 'string') {
      skipped.push(`${at}: ${rep}`)
      continue
    }
    if (!EMAIL.test(rep.rep_email)) {
      skipped.push(`${at}: “${rep.rep_email}” isn’t an email address it can use`)
      continue
    }

    // The type column decides when there is one. The database's own type
    // names work, and so do the sheet's words ("Supplier Fair", "Quota").
    // Without it, the title is read for clear words only (see TITLE_WORDS).
    const typed = text(raw.activity)
    const title = text(raw.event)

    // A growth-target result: a met column, and an optional date for when it
    // was reported. No title, supplier or place.
    if (isGrowthType(typed)) {
      const met = parseMet(raw.met)
      if (met === null) {
        skipped.push(`${at}: a growth_target row needs met set to true or false (got “${text(raw.met)}”)`)
        continue
      }
      const given = text(raw.date)
      const reported = given ? parseDate(raw.date) : today
      if (!reported) {
        skipped.push(`${at}: no date it can read (“${given}”)`)
        continue
      }
      if (reported > today) {
        skipped.push(`${at}: reported ${reported}, which hasn’t happened yet`)
        continue
      }
      const who = settleRep(rep, raw, line, at)
      const row: GrowthRow = { line, email: rep.rep_email, ...who, met, reported_on: reported }
      const earlier = seenGrowth.get(rep.rep_email)
      if (earlier && reported > earlier.reported_on) {
        // A later report in the same file is the latest one, so it's used
        // and the earlier row is the one left out.
        skipped.push(`Row ${earlier.line}: ${rep.rep_email} has a later growth-target result on row ${line} (reported ${reported}), so that one is used`)
        growth[growth.indexOf(earlier)] = row
        seenGrowth.set(rep.rep_email, row)
        continue
      }
      if (earlier) {
        skipped.push(
          reported < earlier.reported_on
            ? `${at}: reported ${reported}, before row ${earlier.line}’s ${earlier.reported_on} result for ${rep.rep_email}, so row ${earlier.line} is used`
            : earlier.met === met
              ? `${at}: ${rep.rep_email} already has a growth-target result on row ${earlier.line}`
              : `${at}: says ${met ? 'met' : 'not met'}, but row ${earlier.line} says ${earlier.met ? 'met' : 'not met'} for ${rep.rep_email} on the same day, so row ${earlier.line} is used. Keep one result per rep in a file.`,
        )
        continue
      }
      seenGrowth.set(rep.rep_email, row)
      growth.push(row)
      continue
    }

    const kind = typed ? parseActivity(typed) : typeFromTitle(title)
    // Can't happen while isGrowthType above uses the same parser, but if the
    // two ever drift apart, leave the row out rather than let toStampRow
    // turn it into the quota.
    if (kind === 'growth') {
      skipped.push(`${at}: “${typed}” reads as the growth target, but not as a growth_target row, so it’s left out. Use type growth_target.`)
      continue
    }
    if (!kind) {
      skipped.push(
        typed
          ? `${at}: no activity type it knows (“${typed}”)`
          : `${at}: can’t tell what kind of activity “${title}” is from its title, so add a type column (in_person_training, virtual_training, supplier_fair, hub_training, club_express, quota or growth_target)`,
      )
      continue
    }

    if (!typed) {
      inferred += 1
      notes.push(`${at}: no type, so “${title}” is read as ${kind === 'club' ? 'Club Express' : kind === 'hub' ? 'a Hub course' : kind === 'fair' ? 'a supplier fair' : 'a supplier training'} from its title`)
    }

    // A training's format: the type column says it when it's
    // in_person_training or virtual_training, otherwise the format column
    // does. If the two disagree, the row is left out rather than guessed.
    const fromType = typed ? formatFromType(typed) : ''
    const fromColumn = parseFormat(raw.format)
    if (kind === 'training' && fromType && fromColumn && fromType !== fromColumn) {
      skipped.push(`${at}: the type says ${fromType} but the format says ${fromColumn}, so it’s left out. Fix one of them.`)
      continue
    }
    // A quota row means the quota was met: the stamp is the seal. One that
    // says not met contradicts itself, and stamping it would hand that rep
    // the seal for good, so it's left out instead.
    if (kind === 'quota' && parseMet(raw.met) === false) {
      skipped.push(`${at}: a quota row that says not met, so it’s left out. A quota row means the quota was met; leave out reps who missed it.`)
      continue
    }
    const format = kind === 'training' ? fromType || fromColumn : ''
    const stamp = toStampRow({ ...raw, activity: kind, format })
    if (typeof stamp === 'string') {
      skipped.push(`${at}: ${stamp}`)
      continue
    }
    if (stamp.activity === 'training' && !format) {
      virtualByDefault += 1
      notes.push(`${at}: no format, so it’s stored as a virtual training and won’t count toward the in-person four`)
    }

    if (stamp.date > today) {
      skipped.push(`${at}: dated ${stamp.date}, which hasn’t happened yet`)
      continue
    }
    if (stamp.date < ISSUE_DATE || stamp.date > EXPIRY_DATE) {
      skipped.push(`${at}: dated ${stamp.date}, outside ${FISCAL_YEAR} (${ISSUE_DATE} to ${EXPIRY_DATE})`)
      continue
    }

    const placed = activityFor(stamp)
    if (typeof placed === 'string') {
      skipped.push(`${at}: ${placed}`)
      continue
    }
    // An event is stored once, under its first spelling. Two sessions with
    // the same title and day from different suppliers can't both be kept,
    // so say so, the way the sheet import does.
    const firstSpelling = spelling.get(looseKey(placed))
    const activity = firstSpelling?.activity ?? placed
    let otherSession = ''
    if (!firstSpelling) spelling.set(looseKey(placed), { activity: placed, line })
    else {
      const supplierDiffers = placed.supplier && activity.supplier && placed.supplier.toLowerCase() !== activity.supplier.toLowerCase()
      const cityDiffers = placed.location && activity.location && placed.location.toLowerCase() !== activity.location.toLowerCase()
      if (supplierDiffers) otherSession = `same event and day as row ${firstSpelling.line} but ${placed.supplier}, not ${activity.supplier}`
      if (supplierDiffers || cityDiffers) {
        notes.push(
          `${at}: ${supplierDiffers ? otherSession : `same event and day as row ${firstSpelling.line} but in ${placed.location}, not ${activity.location}`}, so it’s stored as row ${firstSpelling.line}’s event. Give each session its own title to keep both`,
        )
      }
    }

    const who = settleRep(rep, raw, line, at)

    const stampKey = `${rep.rep_email}|${looseKey(activity)}`
    const earlier = seenStamp.get(stampKey)
    if (earlier !== undefined) {
      skipped.push(
        otherSession
          ? `${at}: ${otherSession}, and ${rep.rep_email} already has it from row ${earlier}, so it’s left out. Give each session its own title to keep both`
          : `${at}: ${rep.rep_email} already has “${activity.title}” on row ${earlier}`,
      )
      continue
    }
    seenStamp.set(stampKey, line)
    rows.push({ line, email: rep.rep_email, ...who, activity, earned_at: stamp.date })
  }
  // Every row for a rep carries the same name, team and company: the ones
  // settled above.
  for (const row of [...rows, ...growth]) {
    const who = firstRep.get(row.email)!
    Object.assign(row, { name: who.name, team: who.team, company: who.company })
  }
  return { rows, growth, skipped, notes, inferred, virtualByDefault }

  // For each email, the first name wins, and the first team and company that
  // aren't blank. A later row that disagrees gets a note rather than silently
  // changing it.
  function settleRep(rep: { rep_email: string; rep_name: string; team: string }, raw: Record<string, unknown>, line: number, at: string) {
    const team = rep.team || null
    if (team && !(TEAMS as readonly string[]).includes(team)) notes.push(`${at}: team “${team}” isn’t one of ${TEAMS.join(', ')}`)
    const company = text(raw.company) || null
    const first = firstRep.get(rep.rep_email)
    if (!first) firstRep.set(rep.rep_email, { line, name: rep.rep_name, team, company })
    else {
      const differs = [
        first.name !== rep.rep_name && `name “${rep.rep_name}”`,
        team && first.team && first.team !== team && `team “${team}”`,
        company && first.company && first.company !== company && `company “${company}”`,
      ].filter(Boolean)
      if (differs.length) notes.push(`${at}: ${differs.join(', ')} for ${rep.rep_email} differs from row ${first.line}, which is used`)
      // A team or company that was blank on the first row is taken from the
      // first row that has one.
      if (!first.team && team) first.team = team
      if (!first.company && company) first.company = company
    }
    return { name: rep.rep_name, team, company }
  }
}

// What's in the database now, as much as the plan needs.
export interface CurrentRep {
  id: string
  email: string
  name: string
  team: string | null
  company: string | null
}
export interface CurrentActivity extends ActivityRow {
  id: string
}
export interface CurrentState {
  reps: CurrentRep[]
  activities: CurrentActivity[]
  stamps: { rep_id: string; activity_id: string }[]
  growth: { rep_id: string; met: boolean; reported_on: string }[]
}

export interface RepChange {
  id: string
  email: string
  set: Partial<Pick<CurrentRep, 'name' | 'team' | 'company'>>
  was: Partial<Pick<CurrentRep, 'name' | 'team' | 'company'>>
}

export interface NewStamp {
  email: string
  activity: string // activityKey of the activity it belongs to (existing or new)
  type: ActivityType
  title: string
  earned_at: string
  source: 'import' | 'admin'
}

// A growth-target result to write. was is the result it replaces, or null
// for a rep with none yet.
export interface GrowthChange {
  email: string
  met: boolean
  reported_on: string
  was: boolean | null
}

export interface Plan {
  newReps: { email: string; name: string; team: string | null; company: string | null }[]
  changedReps: RepChange[]
  sameReps: number
  newActivities: ActivityRow[]
  sameActivities: number
  // Existing activities by activityKey of the CSV's spelling, so stamps can
  // find their id.
  activityIds: Map<string, string>
  newStamps: NewStamp[]
  sameStamps: number
  // Growth-target results that are new or different. The same result
  // reported again is just counted.
  growth: GrowthChange[]
  sameGrowth: number
  notes: string[]
}

export function planImport(rows: AttendanceRow[], growthRows: GrowthRow[], current: CurrentState): Plan {
  const notes: string[] = []
  const repByEmail = new Map(current.reps.map((r) => [r.email, r]))
  const growthByRep = new Map(current.growth.map((g) => [g.rep_id, g]))
  const activityByLoose = new Map(current.activities.map((a) => [looseKey(a), a]))
  const haveStamp = new Set(current.stamps.map((s) => `${s.rep_id}|${s.activity_id}`))

  // Reps: new ones, and changes to a non-blank field.
  const newReps: Plan['newReps'] = []
  const changedReps: RepChange[] = []
  let sameReps = 0
  const seenRep = new Set<string>()
  for (const row of [...rows, ...growthRows].sort((a, b) => a.line - b.line)) {
    if (seenRep.has(row.email)) continue
    seenRep.add(row.email)
    const existing = repByEmail.get(row.email)
    if (!existing) {
      newReps.push({ email: row.email, name: row.name, team: row.team, company: row.company })
      continue
    }
    const set: RepChange['set'] = {}
    const was: RepChange['was'] = {}
    if (row.name && row.name !== existing.name) [set.name, was.name] = [row.name, existing.name]
    if (row.team && row.team !== existing.team) [set.team, was.team] = [row.team, existing.team]
    if (row.company && row.company !== existing.company) [set.company, was.company] = [row.company, existing.company]
    if (Object.keys(set).length) changedReps.push({ id: existing.id, email: row.email, set, was })
    else sameReps += 1
  }

  // Activities: an existing one with the same type, day and title (case and
  // punctuation aside) is reused, and keeps its own supplier and city.
  const newActivities = new Map<string, ActivityRow>()
  const activityIds = new Map<string, string>()
  const sameActivityKeys = new Set<string>()
  for (const row of rows) {
    const key = activityKey(row.activity)
    const existing = activityByLoose.get(looseKey(row.activity))
    if (existing) {
      activityIds.set(key, existing.id)
      if (!sameActivityKeys.has(key)) {
        sameActivityKeys.add(key)
        const differs = [
          row.activity.supplier && existing.supplier && row.activity.supplier !== existing.supplier && `supplier “${row.activity.supplier}” (it has “${existing.supplier}”)`,
          row.activity.location && existing.location && row.activity.location !== existing.location && `city “${row.activity.location}” (it has “${existing.location}”)`,
        ].filter(Boolean)
        if (differs.length) notes.push(`Row ${row.line}: “${existing.title}” is already in the database, so its ${differs.join(' and ')} is left as it is`)
      }
    } else if (!newActivities.has(key)) newActivities.set(key, row.activity)
  }

  // Stamps: anything the rep doesn't have yet. A rep or activity that's new
  // can't have a stamp yet, so those are all new.
  const newStamps: NewStamp[] = []
  let sameStamps = 0
  for (const row of rows) {
    const rep = repByEmail.get(row.email)
    const key = activityKey(row.activity)
    const activityId = activityIds.get(key)
    if (rep && activityId && haveStamp.has(`${rep.id}|${activityId}`)) {
      sameStamps += 1
      continue
    }
    newStamps.push({
      email: row.email,
      activity: key,
      type: row.activity.type,
      title: row.activity.title,
      earned_at: row.earned_at,
      source: row.activity.type === 'quota' ? 'admin' : 'import',
    })
  }

  // Growth targets: the latest report wins. A result reported before the
  // one already in is older news, so it's left as it is (with a note), and
  // re-running an old file can't undo a correction. Otherwise a different
  // result replaces the one there, and the same result again changes
  // nothing.
  const growth: GrowthChange[] = []
  let sameGrowth = 0
  for (const row of growthRows) {
    const rep = repByEmail.get(row.email)
    const stored = rep ? growthByRep.get(rep.id) : undefined
    if (stored && row.reported_on < stored.reported_on) {
      notes.push(`Row ${row.line}: ${row.email}’s growth target was reported ${row.reported_on}, before the ${stored.reported_on} result already in (${stored.met ? 'met' : 'not met'}), so it’s left as it is`)
      continue
    }
    const was = stored ? stored.met : null
    if (was === row.met) sameGrowth += 1
    else growth.push({ email: row.email, met: row.met, reported_on: row.reported_on, was })
  }

  return {
    newReps,
    changedReps,
    sameReps,
    newActivities: [...newActivities.values()],
    sameActivities: sameActivityKeys.size,
    activityIds,
    newStamps,
    sameStamps,
    growth,
    sameGrowth,
    notes,
  }
}

export const planIsEmpty = (plan: Plan) =>
  !plan.newReps.length && !plan.changedReps.length && !plan.newActivities.length && !plan.newStamps.length && !plan.growth.length
