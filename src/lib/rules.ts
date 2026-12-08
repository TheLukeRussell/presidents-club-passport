// The qualifying rules: what each stamp counts toward, which minimums a rep
// has met, and which ones can't be met any more. Pure functions, no React.

import { ACTIVITIES, CLUB_EXPRESS, MINIMUMS, QUOTA_DATE, isResult, type Activity } from '../config'
import { growthOf, stampsOf, type Model, type Rep, type Stamp } from './model'

export interface Context {
  today: string // YYYY-MM-DD
}

export interface Progress {
  activity: Activity
  stamps: Stamp[] // this activity's stamps, in date order
  counted: number // what counts toward the minimum (see countingStamps)
  minimum: number
  met: boolean
  short: number // how many more it takes, 0 once met
  // False once the minimum can't be met this year: a Club Express event
  // that's been and gone without them, a supplier growth target that came
  // in not met, or anything still short once the year closes.
  reachable: boolean
}

export interface RepStats {
  progress: Record<Activity, Progress>
  met: number // minimums met, 0 to 6
  total: number // every stamp, both seals included
  activitiesDone: boolean // all four activities, whatever the year-end results
  qualified: boolean // all six
  outOfReach: Activity[]
  // The supplier growth target as reported: true or false, or null until it
  // comes in. Progress only says met and reachable, and those can't tell a
  // reported "not met" from one that never came in once the year has closed.
  growthResult: boolean | null
}

// Stamps dated after today haven't happened yet, so they don't count. The
// live passport's stamps have no date (Supabase only has counts, and it
// refuses a file dated after today), so they always count.
export function countedStamps(model: Model, rep: Rep, ctx: Context): Stamp[] {
  return stampsOf(model, rep).filter((stamp) => stamp.date <= ctx.today)
}

// Pairs each Club Express event a rep made with the stamp that shows it. A
// stamp matches an event by its name or its date, so "Club Express, Fall" or
// "club express fall" still counts. Each stamp stands for one event at most,
// so the same event typed in twice can't cover the one they missed.
const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')
function clubMatches(stamps: Stamp[]): Map<string, Stamp> {
  const made = new Map<string, Stamp>() // by event title
  for (const s of stamps) {
    if (s.activity !== 'club') continue
    const event = CLUB_EXPRESS.find((e) => !made.has(e.title) && (s.date === e.date || squash(s.event) === squash(e.title)))
    if (event) made.set(event.title, s)
  }
  return made
}

// The Club Express events this rep made, in calendar order.
export function clubEventsMade(stamps: Stamp[]): string[] {
  const made = clubMatches(stamps)
  return CLUB_EXPRESS.filter((event) => made.has(event.title)).map((event) => event.title)
}

// The Club Express events that have been and gone without this rep. Someone
// who started after an event missed it too: the rule is both.
export function clubEventsMissed(stamps: Stamp[], ctx: Context): string[] {
  const made = clubMatches(stamps)
  return CLUB_EXPRESS.filter((event) => event.date < ctx.today && !made.has(event.title)).map((event) => event.title)
}

// The stamps that count toward an activity's minimum, in date order:
// in-person sessions for trainings, one stamp per event for Club Express, and
// every stamp for the rest.
export function countingStamps(activity: Activity, stamps: Stamp[]): Stamp[] {
  const mine = stamps.filter((s) => s.activity === activity)
  if (activity === 'training') return mine.filter((s) => s.format === 'in person')
  if (activity === 'club') {
    const made = new Set(clubMatches(mine).values())
    return mine.filter((s) => made.has(s))
  }
  return mine
}

// The supplier growth target isn't stamped: it's a result that comes in met
// or not met once the year closes. Not met is final, so it's out of reach.
// One that hasn't come in is pending until December 31 and, like a quota that
// hasn't been hit, out of reach after that: the program's rule is that the
// results are due by then. A later import puts it right (RepStats keeps
// growthResult, so the messages can tell "came in not met" from "never came").
function growthProgress(result: boolean | null, ctx: Context): Progress {
  const met = result === true
  const minimum = MINIMUMS.growth
  const reachable = met || (result === null && ctx.today <= QUOTA_DATE)
  return { activity: 'growth', stamps: [], counted: met ? 1 : 0, minimum, met, short: met ? 0 : minimum, reachable }
}

function progressOf(activity: Activity, all: Stamp[], ctx: Context): Progress {
  const stamps = all.filter((s) => s.activity === activity)
  const counted = countingStamps(activity, stamps).length
  const minimum = MINIMUMS[activity]
  const met = counted >= minimum
  let reachable = true
  if (!met && activity === 'club') reachable = clubEventsMissed(all, ctx).length === 0
  if (!met && ctx.today > QUOTA_DATE) reachable = false
  return { activity, stamps, counted, minimum, met, short: Math.max(minimum - counted, 0), reachable }
}

export function repStats(model: Model, rep: Rep, ctx: Context): RepStats {
  const all = countedStamps(model, rep, ctx)
  const growth = growthOf(model, rep, ctx.today)
  const progress = Object.fromEntries(
    ACTIVITIES.map((a) => [a, a === 'growth' ? growthProgress(growth, ctx) : progressOf(a, all, ctx)]),
  ) as Record<Activity, Progress>
  const met = ACTIVITIES.filter((a) => progress[a].met).length
  const activitiesDone = ACTIVITIES.every((a) => isResult(a) || progress[a].met)
  return {
    progress,
    met,
    total: all.length + (progress.growth.met ? 1 : 0),
    activitiesDone,
    qualified: met === ACTIVITIES.length,
    outOfReach: ACTIVITIES.filter((a) => !progress[a].reachable),
    growthResult: growth,
  }
}

// What's still missing, in activity order. The year-end results are in here
// too, though a rep can't schedule either one.
export function stillNeeded(stats: RepStats): Progress[] {
  return ACTIVITIES.map((a) => stats.progress[a]).filter((p) => !p.met)
}

export type Status = 'qualified' | 'on-track' | 'out-of-reach' | 'to-go'

// One word for where a rep stands. On track means every activity is done and
// only year-end results are left to come.
export function statusOf(stats: RepStats): Status {
  if (stats.qualified) return 'qualified'
  if (stats.outOfReach.length) return 'out-of-reach'
  if (stats.activitiesDone) return 'on-track'
  return 'to-go'
}

// The latest day anyone earned a stamp, up to today. Standings measures
// "change" against the board as it stood the day before. The live passport's
// stamps have no dates, so it has no change to show.
export function lastStampDay(model: Model, ctx: Context): string | null {
  for (let i = model.stamps.length - 1; i >= 0; i--) {
    const { date } = model.stamps[i]
    if (date && date <= ctx.today) return date
  }
  return null
}
