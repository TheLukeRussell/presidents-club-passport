// The words for where a rep stands. The data page gets a head and a line under
// it, the activity pages and the seal pages get an endorsement once the demo
// records something, and the board and checklist get short labels. Kept here
// so the wording follows the rules exactly and the tests can check it.
//
// Everything here is counts: no event, supplier, date or place, so the demo
// and the live passport (which only has counts) read the same. The one date
// is when the year-end results come in.

import { ACTIVITIES, PROGRAM_YEAR, QUOTA_DATE, type Activity, type Result } from '../config'
import { longDate } from './format'
import { clubEventsMissed, stillNeeded, type Context, type Progress, type RepStats, type Status } from './rules'

const NBSP = '\u00a0'
const WORDS = ['None', 'One', 'Two', 'Three', 'Four', 'Five', 'Six']
const nb = (text: string) => text.replace(/ /g, NBSP)

// "a, b and c"
export function joinAnd(items: string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
}

// "December 31", the day the year-end results are final, for tight spots
// like the data page. Sentences use resultsFinal, which has the year.
export const resultsDay = () => longDate(QUOTA_DATE).replace(/, \d{4}$/, '')
// "December 31, 2027".
export const resultsFinal = () => longDate(QUOTA_DATE)

// The year-end results still to come, as one sentence in the program's own
// words: "Quota and supplier growth results final December 31". The
// checklist asks for the year as well ("…December 31, 2027"); the status
// lines leave it off, since the whole passport is 2027 and they're short on
// room. Empty once neither is pending.
export function resultsWhen(stats: RepStats, withYear = false): string {
  const pending = (['quota', 'growth'] as const).filter((r) => !stats.progress[r].met && stats.progress[r].reachable)
  if (!pending.length) return ''
  const names: Record<Result, string> = { quota: 'Quota', growth: 'Supplier growth' }
  const which = pending.length === 2 ? 'Quota and supplier growth' : names[pending[0]]
  return `${which} results final ${withYear ? resultsFinal() : resultsDay()}`
}

// What one unmet minimum still takes, as a phrase: "2 more in-person
// trainings", "1 more fair", "1 more Club Express event".
export function needPhrase(p: Progress): string {
  const n = p.short
  switch (p.activity) {
    case 'training':
      return `${n} more in-person training${n === 1 ? '' : 's'}`
    case 'fair':
      return `${n} more fair${n === 1 ? '' : 's'}`
    case 'hub':
      return `${n} more Hub course${n === 1 ? '' : 's'}`
    case 'club':
      return n === 2 ? 'both Club Express events' : `${n} more Club Express event${n === 1 ? '' : 's'}`
    case 'quota':
      return 'the quota'
    case 'growth':
      return 'the supplier growth target'
  }
}

// Progress on one minimum, as the checklist and the board print it. Extras
// past the minimum don't show here: 6 in-person trainings reads "4 of 4".
export const countOf = (p: Progress) => `${Math.min(p.counted, p.minimum)} of ${p.minimum}`

export function progressLabel(p: Progress): string {
  if (p.activity === 'quota') return p.met ? 'Achieved' : 'Not yet'
  if (p.activity === 'growth') return p.met ? 'Met' : p.reachable ? 'Not yet' : 'Not met'
  const of = countOf(p)
  return p.activity === 'training' ? `${of} in person` : of
}

// One or two words for the board's Status column.
export function statusWord(status: Status, stats: RepStats): string {
  switch (status) {
    case 'qualified':
      return 'Qualified'
    case 'on-track':
      return 'On track'
    case 'out-of-reach':
      return 'Out of reach'
    case 'to-go':
      return `${ACTIVITIES.length - stats.met} to go`
  }
}

// The data page's message: a head, and a line under it saying what's left.
export function lineMessage(stats: RepStats, ctx: Context): { head: string; sub: string } {
  if (stats.qualified) {
    return { head: 'Qualified for President’s Club', sub: `All six minimums met. See you on the trip in ${PROGRAM_YEAR + 1}.` }
  }
  if (stats.outOfReach.includes('club')) {
    const missed = clubEventsMissed(stats.progress.club.stamps, ctx).length
    return {
      head: 'Out of reach this year',
      sub: `Club Express takes both events, and ${missed === 1 ? 'one has' : 'both have'} passed.`,
    }
  }
  // Say why when the growth target is the only thing missing and it was
  // reported not met, before December 31 or after. Anything else out of reach
  // once the year has closed gets the general line below.
  if (stats.outOfReach.length === 1 && stats.outOfReach[0] === 'growth' && stats.growthResult === false) {
    return { head: 'Out of reach this year', sub: 'The supplier growth target came in not met.' }
  }
  if (stats.outOfReach.length) {
    return { head: 'Out of reach this year', sub: 'The year closed before every minimum was met.' }
  }
  const when = resultsWhen(stats)
  if (stats.activitiesDone) {
    return { head: 'All four activities done', sub: `${when}.` }
  }
  const needs = stillNeeded(stats).filter((p) => p.activity !== 'quota' && p.activity !== 'growth')
  const left = ACTIVITIES.length - stats.met
  return {
    head: `${WORDS[left]} to go`,
    sub: `${capital(joinAnd(needs.map(needPhrase)))}.${when ? ` ${when}.` : ''}`,
  }
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

// The data page's year-end cell: one head and a line under it for both
// results, and which seal to show beside them, if any.
export function yearEnd(stats: RepStats): { head: string; sub: string; seal: Result | null } {
  const quota = stats.progress.quota
  const growth = stats.progress.growth
  const day = nb(resultsDay())
  if (quota.met && growth.met) return { head: 'Both met', sub: 'Quota and growth', seal: 'quota' }
  if (quota.met) return { head: 'Quota hit', sub: growth.reachable ? `Growth due ${day}` : 'Growth not met', seal: 'quota' }
  if (growth.met) return { head: 'Growth met', sub: quota.reachable ? `Quota due ${day}` : 'Quota not hit', seal: 'growth' }
  if (!growth.reachable && quota.reachable) return { head: 'Growth not met', sub: `Quota due ${day}`, seal: null }
  if (!quota.reachable) return { head: 'Not met', sub: 'Quota and growth', seal: null }
  return { head: 'Results due', sub: day, seal: null }
}

// Short name for each activity's count in an endorsement.
const COUNT_NAMES: Record<Activity, string> = {
  training: 'In person',
  fair: 'Fairs',
  hub: 'Hub',
  club: 'Club Express',
  quota: 'Quota',
  growth: 'Growth target',
}

// Where the rep stands overall, for the end of an endorsement.
function overall(stats: RepStats): string {
  if (stats.qualified) return 'Qualified for President’s Club'
  if (stats.activitiesDone) return 'All four activities done'
  return `${stats.met} of ${ACTIVITIES.length} met`
}

// Written on an activity page or a seal page once the demo records something
// there, like an officer's note: what landed, the count on this page, and
// where that leaves you. No date: the passport only keeps counts.
// Non-breaking spaces keep "2 of 2" from splitting.
// The two year-end results only get one once their seal is pressed: a growth
// target that came in not met has its own line on its page (SealPage).
export function endorsement(activity: Activity, stats: RepStats): string {
  const p = stats.progress[activity]
  if (activity === 'quota' || activity === 'growth') return `Sealed. ${overall(stats)}.`
  const count = `${COUNT_NAMES[activity]} ${nb(countOf(p))}${p.met ? ', done' : ''}`
  return `Stamped. ${count}. ${overall(stats)}.`
}
