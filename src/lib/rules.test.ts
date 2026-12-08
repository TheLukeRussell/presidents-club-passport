// Tests for the qualifying rules: what counts, which minimums are met, what's
// out of reach, and the one-word status.

import { describe, expect, it } from 'vitest'
import { ACTIVITIES, clubExpress, DEMO_TODAY, ISSUE_DATE, MINIMUMS, QUOTA_DATE } from '../config'
import { buildModel } from './model'
import { clubEventsMade, clubEventsMissed, countedStamps, countingStamps, lastStampDay, repStats, statusOf, stillNeeded } from './rules'
import { modelOf, repOf, sheet, stampRow, statsOf, TODAY } from './test-helpers'

// Spring has passed by the demo's today; Fall is the demo's today.
const SPRING = clubExpress('spring')
const FALL = clubExpress('fall')
// The day after the year closes.
const YEAR_CLOSED = { today: '2028-01-01' }
// Everything it takes, both year-end results included.
const DONE = '4 in person, 2 fairs, 2 hub, spring, fall'
const ALL = `${DONE}, quota, growth`

describe('the minimums', () => {
  it('match the brief', () => {
    expect(MINIMUMS).toEqual({ training: 4, fair: 2, hub: 2, club: 2, quota: 1, growth: 1 })
    expect(ACTIVITIES).toEqual(['training', 'fair', 'hub', 'club', 'quota', 'growth'])
  })
})

describe('trainings', () => {
  it('count only in-person sessions toward the minimum, though every one is a stamp', () => {
    const { progress, total } = statsOf('3 in person, 5 virtual')
    expect(progress.training).toMatchObject({ counted: 3, minimum: 4, met: false, short: 1 })
    expect(progress.training.stamps).toHaveLength(8)
    expect(total).toBe(8)
  })

  it('meet the minimum at four in person, with extras still counted', () => {
    expect(statsOf('4 in person').progress.training).toMatchObject({ counted: 4, met: true, short: 0 })
    expect(statsOf('6 in person, 2 virtual').progress.training).toMatchObject({ counted: 6, met: true, short: 0 })
  })

  it('never meet the minimum on virtual sessions alone', () => {
    expect(statsOf('6 virtual').progress.training).toMatchObject({ counted: 0, met: false, short: 4 })
  })

  it('treat a training with no format as virtual', () => {
    const stats = statsOf('3 in person', TODAY, (name) => [stampRow(name, 'training', '2027-05-26', { format: '' })])
    expect(stats.progress.training).toMatchObject({ counted: 3, met: false })
    expect(stats.total).toBe(4)
  })
})

describe('repStats', () => {
  it('counts each minimum on its own', () => {
    const stats = statsOf('3 in person, 1 virtual, 2 fairs, 1 hub, spring')
    expect(ACTIVITIES.map((a) => [a, stats.progress[a].counted, stats.progress[a].met])).toEqual([
      ['training', 3, false],
      ['fair', 2, true],
      ['hub', 1, false],
      ['club', 1, false],
      ['quota', 0, false],
      ['growth', 0, false],
    ])
    expect(stats).toMatchObject({ met: 1, total: 8, activitiesDone: false, qualified: false, outOfReach: [] })
  })

  it('has activities done once all four are met, and qualified with both year-end results too', () => {
    expect(statsOf(DONE)).toMatchObject({ met: 4, activitiesDone: true, qualified: false })
    expect(statsOf(`${DONE}, quota`)).toMatchObject({ met: 5, activitiesDone: true, qualified: false })
    expect(statsOf(ALL)).toMatchObject({ met: 6, total: 12, activitiesDone: true, qualified: true })
  })

  it('counts each gold seal as a stamp, and once is enough', () => {
    expect(statsOf('quota').progress.quota).toMatchObject({ counted: 1, minimum: 1, met: true })
    expect(statsOf('quota').total).toBe(1)
    expect(statsOf('growth').progress.growth).toMatchObject({ counted: 1, minimum: 1, met: true, stamps: [] })
    expect(statsOf('growth').total).toBe(1)
    expect(statsOf('quota, growth').total).toBe(2)
  })

  it('starts the year at zero, with nothing out of reach', () => {
    expect(statsOf('', { today: ISSUE_DATE })).toMatchObject({ met: 0, total: 0, activitiesDone: false, qualified: false, outOfReach: [] })
  })

  it('ignores stamps dated after today', () => {
    const later = (name: string) => [stampRow(name, 'fair', '2027-10-17'), stampRow(name, 'hub', '2027-10-22')]
    const stats = statsOf('1 fair', TODAY, later)
    expect(stats.progress.fair.counted).toBe(1)
    expect(stats.total).toBe(1)
    // The same stamps count once their day comes.
    expect(statsOf('1 fair', { today: '2027-10-22' }, later).total).toBe(3)
  })
})

describe('countedStamps', () => {
  it('keeps today’s stamps and drops tomorrow’s', () => {
    const model = buildModel(sheet({ Ana: '' }, [stampRow('Ana', 'club', FALL.date), stampRow('Ana', 'fair', '2027-10-15')]))
    expect(countedStamps(model, repOf(model, 'Ana'), TODAY).map((s) => s.activity)).toEqual(['club'])
  })
})

describe('Club Express', () => {
  it('stays reachable while both events are still to come', () => {
    const before = { today: '2027-06-01' }
    expect(statsOf('', before).progress.club).toMatchObject({ met: false, reachable: true, short: 2 })
  })

  it('stays reachable on the day of an event a rep isn’t stamped for yet', () => {
    expect(statsOf('spring', { today: FALL.date }).progress.club.reachable).toBe(true)
    expect(statsOf('', { today: SPRING.date }).progress.club.reachable).toBe(true)
  })

  it('goes out of reach once an event has passed without them', () => {
    const stats = statsOf('4 in person, 2 fairs, 2 hub')
    expect(stats.progress.club).toMatchObject({ met: false, reachable: false })
    expect(stats.outOfReach).toEqual(['club'])
    expect(statusOf(stats)).toBe('out-of-reach')
  })

  it('is out of reach for a new hire who started after the spring event', () => {
    const stats = statsOf({ start: '2027-09-01' })
    expect(stats.outOfReach).toEqual(['club'])
    expect(statusOf(stats)).toBe('out-of-reach')
  })

  it('matches a stamp to its event by name or by date', () => {
    const byName = [stampRow('Ana', 'club', '2027-06-18', { event: 'Club Express, Spring' })]
    const byDate = [stampRow('Ana', 'club', SPRING.date, { event: 'Greenville kickoff' })]
    const other = [stampRow('Ana', 'club', '2027-06-18', { event: 'Regional kickoff' })]
    const stampsOf = (rows: ReturnType<typeof stampRow>[]) => buildModel({ reps: sheet({ Ana: '' }).reps, stamps: rows }).stamps
    expect(clubEventsMissed(stampsOf(byName), TODAY)).toEqual([])
    expect(clubEventsMissed(stampsOf(byDate), TODAY)).toEqual([])
    expect(clubEventsMissed(stampsOf(other), TODAY)).toEqual([SPRING.title])
  })

  it('names every event that has passed without them', () => {
    expect(clubEventsMissed([], { today: '2027-10-15' })).toEqual([SPRING.title, FALL.title])
    expect(clubEventsMissed([], TODAY)).toEqual([SPRING.title])
    expect(clubEventsMissed([], { today: SPRING.date })).toEqual([])
  })

  it('never counts another activity’s stamp from the same day', () => {
    const stats = statsOf('', TODAY, (name) => [stampRow(name, 'fair', SPRING.date)])
    expect(stats.progress.club.reachable).toBe(false)
  })

  // Spring typed in twice, a day apart, is still one event: Fall is missing.
  it('counts events, not stamps, so a duplicate row can’t meet it', () => {
    const twice = (name: string) => [stampRow(name, 'club', '2027-06-18', { event: 'Club Express Spring' })]
    const stats = statsOf('spring', TODAY, twice)
    expect(stats.progress.club).toMatchObject({ counted: 1, met: false, short: 1, reachable: true })
    expect(stats.progress.club.stamps).toHaveLength(2)
    expect(stats.total).toBe(2)
    expect(statsOf('spring, fall', TODAY, twice).progress.club).toMatchObject({ counted: 2, met: true })
  })

  it('doesn’t count a stamp that matches neither event', () => {
    const stats = statsOf('fall', TODAY, (name) => [stampRow(name, 'club', '2027-06-18', { event: 'Regional kickoff' })])
    expect(stats.progress.club).toMatchObject({ counted: 1, met: false, reachable: false })
    expect(stats.outOfReach).toEqual(['club'])
  })

  // Named Spring but dated on Fall's day: one stamp, one event.
  it('lets one stamp stand for one event only', () => {
    const odd = [stampRow('Ana', 'club', FALL.date, { event: 'Club Express Spring' })]
    const stamps = buildModel({ reps: sheet({ Ana: '' }).reps, stamps: odd }).stamps
    expect(clubEventsMade(stamps)).toEqual([SPRING.title])
    expect(clubEventsMissed(stamps, { today: '2027-10-15' })).toEqual([FALL.title])
  })
})

describe('clubEventsMade', () => {
  it('lists the events made, in calendar order', () => {
    const model = modelOf({ Ana: 'fall, spring', Ben: 'spring', Cy: '' })
    const made = (name: string) => clubEventsMade(model.byRep.get(repOf(model, name).email) ?? [])
    expect(made('Ana')).toEqual([SPRING.title, FALL.title])
    expect(made('Ben')).toEqual([SPRING.title])
    expect(made('Cy')).toEqual([])
  })
})

describe('countingStamps', () => {
  it('keeps what counts toward each minimum, in date order', () => {
    const model = modelOf({ Ana: '2 in person, 2 virtual, 1 fair, spring, fall' }, [stampRow('Ana', 'club', '2027-06-18', { event: 'Club Express Spring' })])
    const stamps = model.byRep.get(repOf(model, 'Ana').email)!
    expect(countingStamps('training', stamps).map((s) => s.format)).toEqual(['in person', 'in person'])
    expect(countingStamps('fair', stamps)).toHaveLength(1)
    expect(countingStamps('club', stamps).map((s) => s.date)).toEqual([SPRING.date, FALL.date])
    expect(countingStamps('hub', stamps)).toEqual([])
  })
})

describe('the quota', () => {
  it('stays reachable until the year closes', () => {
    expect(statsOf('').progress.quota.reachable).toBe(true)
    expect(statsOf('', { today: QUOTA_DATE }).progress.quota.reachable).toBe(true)
  })

  it('puts every unmet minimum out of reach once the year has closed', () => {
    const stats = statsOf(DONE, YEAR_CLOSED)
    expect(stats.outOfReach).toEqual(['quota', 'growth'])
    expect(statusOf(stats)).toBe('out-of-reach')
    expect(statsOf('2 fairs', YEAR_CLOSED).outOfReach).toEqual(['training', 'hub', 'club', 'quota', 'growth'])
  })
})

describe('the supplier growth target', () => {
  it('is a result, not a stamp: pending until it comes in, then met or not', () => {
    expect(statsOf('').progress.growth).toMatchObject({ counted: 0, met: false, short: 1, reachable: true })
    expect(statsOf('growth').progress.growth).toMatchObject({ counted: 1, met: true, short: 0, reachable: true })
    expect(statsOf('growth not met').progress.growth).toMatchObject({ counted: 0, met: false, short: 1, reachable: false })
    expect(statsOf('growth not met').total).toBe(0)
  })

  it('puts a rep out of reach as soon as it comes in not met', () => {
    const stats = statsOf(`${DONE}, quota, growth not met`)
    expect(stats.outOfReach).toEqual(['growth'])
    expect(statusOf(stats)).toBe('out-of-reach')
  })

  it('goes out of reach with the rest once the year closes without it', () => {
    expect(statsOf('', { today: QUOTA_DATE }).progress.growth.reachable).toBe(true)
    expect(statsOf('', YEAR_CLOSED).progress.growth.reachable).toBe(false)
    expect(statsOf('growth', YEAR_CLOSED).progress.growth.reachable).toBe(true)
  })

  it('takes the latest result for a rep', () => {
    const model = buildModel({ ...sheet({ Ana: '' }), growth: [{ rep_email: 'ana@example.com', met: true }] })
    expect(repStats(model, repOf(model, 'Ana'), TODAY).progress.growth.met).toBe(true)
    const ignored = buildModel({ ...sheet({ Ana: '' }), growth: [{ rep_email: 'nobody@example.com', met: true }] })
    expect(ignored.growth.size).toBe(0)
  })
})

describe('statusOf', () => {
  it('reads qualified, on track, out of reach or to go', () => {
    expect(statusOf(statsOf(ALL))).toBe('qualified')
    expect(statusOf(statsOf(DONE))).toBe('on-track')
    // One year-end result in and the other still to come is still on track.
    expect(statusOf(statsOf(`${DONE}, quota`))).toBe('on-track')
    expect(statusOf(statsOf('4 in person, 2 fairs, 2 hub'))).toBe('out-of-reach')
    expect(statusOf(statsOf('3 in person, 1 fair, 1 hub, spring'))).toBe('to-go')
    // The year-end results alone don't make a rep on track.
    expect(statusOf(statsOf('quota, growth, spring'))).toBe('to-go')
  })
})

describe('stillNeeded', () => {
  it('lists the unmet minimums in activity order, the year-end results included', () => {
    expect(stillNeeded(statsOf('4 in person, 1 fair, spring')).map((p) => p.activity)).toEqual(['fair', 'hub', 'club', 'quota', 'growth'])
    expect(stillNeeded(statsOf(ALL))).toEqual([])
  })
})

describe('lastStampDay', () => {
  it('is the latest stamp up to today', () => {
    const model = modelOf({ Ana: '2 fairs', Ben: '1 hub' }, [stampRow('Ben', 'fair', '2027-10-17')])
    expect(lastStampDay(model, TODAY)).toBe('2027-04-15')
    expect(lastStampDay(model, { today: QUOTA_DATE })).toBe('2027-10-17')
    expect(lastStampDay(model, { today: ISSUE_DATE })).toBeNull()
  })

  it('is today once something is stamped today', () => {
    const model = modelOf({ Ana: '2 fairs, fall' })
    expect(lastStampDay(model, TODAY)).toBe(DEMO_TODAY)
  })

  it('is null with no stamps at all', () => {
    expect(lastStampDay(modelOf({ Ana: '' }), TODAY)).toBeNull()
  })

  // The live passport only has counts, so its stamps have no dates.
  it('is null when no stamp has a date', () => {
    const model = buildModel({ reps: sheet({ Ana: '' }).reps, stamps: [stampRow('Ana', 'fair', '')] })
    expect(lastStampDay(model, TODAY)).toBeNull()
  })
})

describe('the rep', () => {
  it('reads the same stats for the same rep in a bigger model', () => {
    const solo = statsOf('3 in person, 2 fairs')
    const model = modelOf({ Ana: '3 in person, 2 fairs', Ben: '4 in person, 2 hub, spring' })
    expect(repStats(model, repOf(model, 'Ana'), TODAY)).toEqual(solo)
  })
})
