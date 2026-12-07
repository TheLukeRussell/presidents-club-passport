// Demo-only logic: what the Record buttons stamp, who else gets the same
// stamp, the year-end results, and which rep the demo opens as. Pure, so the
// tests can pin it down.

import { DEMO_EVENTS, HUB_COURSES, type Activity } from '../config'
import demoGrowthFile from '../data/demo-growth-targets.json'
import type { GrowthRow, StampRow } from '../data/types'
import { findRep, stampsOf, type Model, type Rep } from './model'
import { unitFor } from './random'
import { repStats, type Context } from './rules'

// A moment that still has to play, as `${email}|${what}`: a stamp landing on
// an activity's page, a seal pressed on a result's page, or 'qualified', the
// cover's celebration once the sixth minimum is met.
export const landingKey = (email: string, what: Activity | 'qualified') => `${email}|${what}`

// Trainings, fairs and Club Express happen in a room full of reps. A Hub
// course and the quota are one rep's own.
export const GROUP_EVENTS: readonly Activity[] = ['training', 'fair', 'club']

// The stamp Record gives this rep for an activity, dated today, or null when
// there's nothing to give: they already have today's, every Hub course is
// done, or the quota seal is already in. The growth target is never a stamp:
// it comes in with the quota (see demoGrowth).
export function demoStamp(model: Model, rep: Rep, activity: Activity, ctx: Context): StampRow | null {
  if (activity === 'growth') return null
  const have = stampsOf(model, rep)
  let row: StampRow
  if (activity === 'hub') {
    const course = HUB_COURSES.find((c) => !have.some((s) => s.activity === 'hub' && s.event === c.event))
    if (!course) return null
    row = { rep_email: rep.email, activity, event: course.event, supplier: course.supplier, date: ctx.today, format: '', location: '' }
  } else {
    if (activity === 'quota' && have.some((s) => s.activity === 'quota')) return null
    const e = DEMO_EVENTS[activity]
    row = { rep_email: rep.email, activity, event: e.event, supplier: e.supplier, date: ctx.today, format: e.format, location: e.location }
  }
  if (have.some((s) => s.activity === activity && s.date === row.date && s.event === row.event)) return null
  return row
}

// Who gets stamped when Record runs: the rep, plus for a group event one
// seeded coin flip for everyone else, so the same reps show up every time.
export function pickAttendees(model: Model, activity: Activity, rep: Rep, share: number, seed: number, ctx: Context): string[] {
  if (!GROUP_EVENTS.includes(activity)) return [rep.email]
  return model.reps
    .filter((r) => r.email === rep.email || (unitFor(`${r.email}|${activity}`, seed) < share && (!r.start || r.start <= ctx.today)))
    .filter((r) => demoStamp(model, r, activity, ctx) !== null)
    .map((r) => r.email)
    .sort()
}

// Every stamp a recording adds, given who it went to.
export function demoStamps(model: Model, activity: Activity, emails: readonly string[], ctx: Context): StampRow[] {
  const byEmail = new Map(model.reps.map((r) => [r.email, r]))
  return emails
    .map((email) => byEmail.get(email))
    .filter((rep): rep is Rep => Boolean(rep))
    .map((rep) => demoStamp(model, rep, activity, ctx))
    .filter((row): row is StampRow => row !== null)
}

// Made-up supplier growth-target results for the sample reps, from
// src/data/demo-growth-targets.json. Record year-end results brings in the
// rep's one along with the quota, dated the day it's recorded. A rep who
// isn't in the file (a local export, say) is counted as met.
const GROWTH_RESULTS = new Map(demoGrowthFile.growth_targets.map((row) => [row.rep_email, row.met]))
export function demoGrowth(emails: readonly string[], date: string): GrowthRow[] {
  return emails.map((email) => ({ rep_email: email, met: GROWTH_RESULTS.get(email) ?? true, date }))
}

// Open the demo as `preferred` (DEMO_REP in config) when they're in the data,
// so a bigger file doesn't swap the demo over to someone else. Otherwise
// whoever has the most to do and could still qualify, which shows off the
// most Record buttons.
export function pickDefaultRep(model: Model, ctx: Context, preferred?: string): Rep | undefined {
  const pinned = preferred ? findRep(model, preferred) : undefined
  if (pinned) return pinned
  const candidates = model.reps
    .map((rep) => ({ rep, stats: repStats(model, rep, ctx) }))
    .filter(({ stats }) => stats.outOfReach.length === 0)
    .sort((a, b) => a.stats.met - b.stats.met || b.stats.total - a.stats.total || a.rep.name.localeCompare(b.rep.name))
  return candidates[0]?.rep ?? model.reps[0]
}
