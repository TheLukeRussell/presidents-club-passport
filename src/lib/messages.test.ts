// Tests for the wording: the data page's message and year-end cell, the
// endorsements, and the short labels on the checklist and the board. All of
// it is counts: no event, supplier, date or place.

import { describe, expect, it } from 'vitest'
import { DEMO_TODAY, HUB_COURSES, type Activity } from '../config'
import type { StampRow } from '../data/types'
import { countOf, endorsement, joinAnd, lineMessage, needPhrase, progressLabel, resultsDay, resultsFinal, resultsWhen, statusWord, yearEnd } from './messages'
import { repStats, statusOf, type Context } from './rules'
import { modelOf, repOf, stampRow, statsOf, TODAY, type Who } from './test-helpers'

const NB = ' '
const HANNAH = '3 in person, 1 fair, 1 hub, Club Express Spring'
const DONE = '4 in person, 2 fairs, 2 hub, spring, fall'
const ALL = `${DONE}, quota, growth`

// Four trainings, two fairs and two Hub courses, all before Club Express Spring.
const early = (name: string): StampRow[] => [
  ...['2027-01-07', '2027-01-14', '2027-01-21', '2027-01-28'].map((date) => stampRow(name, 'training', date)),
  stampRow(name, 'fair', '2027-02-04'),
  stampRow(name, 'fair', '2027-02-11', { event: 'Another fair' }),
  stampRow(name, 'hub', '2027-02-18'),
  stampRow(name, 'hub', '2027-02-25', { event: HUB_COURSES[1].event }),
]

// Records one more stamp on top of a story, the way the demo does, and hands
// back the stats after it.
function recordOn(story: string, row: (name: string) => StampRow) {
  const model = modelOf({ Ana: story }, [row('Ana')])
  return repStats(model, repOf(model, 'Ana'), TODAY)
}

describe('joinAnd', () => {
  it('joins with commas and a last “and”', () => {
    expect(joinAnd([])).toBe('')
    expect(joinAnd(['a'])).toBe('a')
    expect(joinAnd(['a', 'b'])).toBe('a and b')
    expect(joinAnd(['a', 'b', 'c'])).toBe('a, b and c')
  })
})

describe('resultsWhen', () => {
  it('says which year-end results are still to come, and when they’re final', () => {
    // The day alone and the status sentence leave off the year (the whole
    // passport is 2027); the checklist's sentence has it.
    expect(resultsDay()).toBe('December 31')
    expect(resultsFinal()).toBe('December 31, 2027')
    expect(resultsWhen(statsOf(''))).toBe('Quota and supplier growth results final December 31')
    expect(resultsWhen(statsOf('quota'))).toBe('Supplier growth results final December 31')
    expect(resultsWhen(statsOf('growth'))).toBe('Quota results final December 31')
    expect(resultsWhen(statsOf('quota, growth'))).toBe('')
    // A growth target that came in not met isn't still to come.
    expect(resultsWhen(statsOf('growth not met'))).toBe('Quota results final December 31')
    // The checklist asks for the year too, in the program's own words.
    expect(resultsWhen(statsOf(''), true)).toBe('Quota and supplier growth results final December 31, 2027')
    expect(resultsWhen(statsOf('quota'), true)).toBe('Supplier growth results final December 31, 2027')
  })
})

describe('needPhrase', () => {
  const need = (story: string, activity: Activity, ctx: Context = TODAY) => needPhrase(statsOf(story, ctx).progress[activity])

  it('counts what each minimum still takes', () => {
    expect(need('3 in person', 'training')).toBe('1 more in-person training')
    expect(need('1 in person, 5 virtual', 'training')).toBe('3 more in-person trainings')
    expect(need('1 fair', 'fair')).toBe('1 more fair')
    expect(need('', 'fair')).toBe('2 more fairs')
    expect(need('1 hub', 'hub')).toBe('1 more Hub course')
    expect(need('', 'hub')).toBe('2 more Hub courses')
    expect(need('', 'quota')).toBe('the quota')
    expect(need('', 'growth')).toBe('the supplier growth target')
  })

  // Counts only: the event still to come isn't named.
  it('counts Club Express events without naming them', () => {
    expect(need('', 'club', { today: '2027-01-01' })).toBe('both Club Express events')
    expect(need('spring', 'club')).toBe('1 more Club Express event')
    expect(need('spring', 'club', { today: '2027-10-15' })).toBe('1 more Club Express event')
  })

  // Spring twice is still one event, and Spring typed with the wrong day
  // still counts by its name.
  it('matches Club Express events the way the rules do', () => {
    const springTwice = statsOf('spring', TODAY, (name) => [stampRow(name, 'club', '2027-06-18', { event: 'Club Express Spring' })])
    expect(needPhrase(springTwice.progress.club)).toBe('1 more Club Express event')
    const springDay = { today: '2027-06-17' }
    const dayEarly = statsOf('', springDay, (name) => [stampRow(name, 'club', '2027-06-16', { event: 'club express spring' })])
    expect(needPhrase(dayEarly.progress.club)).toBe('1 more Club Express event')
  })
})

describe('progressLabel and countOf', () => {
  const label = (story: string, activity: Activity, ctx: Context = TODAY) => progressLabel(statsOf(story, ctx).progress[activity])

  it('caps the count at the minimum, so extras don’t show', () => {
    expect(label('6 in person, 2 virtual', 'training')).toBe('4 of 4 in person')
    expect(label('4 fairs', 'fair')).toBe('2 of 2')
    expect(countOf(statsOf('6 in person').progress.training)).toBe('4 of 4')
  })

  it('counts in-person trainings only', () => {
    expect(label('2 in person, 6 virtual', 'training')).toBe('2 of 4 in person')
    expect(label('', 'training')).toBe('0 of 4 in person')
  })

  it('reads the rest as plain counts and the two results as words', () => {
    expect(label('1 fair', 'fair')).toBe('1 of 2')
    expect(label('', 'hub')).toBe('0 of 2')
    expect(label('spring', 'club')).toBe('1 of 2')
    expect(label('', 'quota')).toBe('Not yet')
    expect(label('quota', 'quota')).toBe('Achieved')
    expect(label('', 'growth')).toBe('Not yet')
    expect(label('growth', 'growth')).toBe('Met')
    expect(label('growth not met', 'growth')).toBe('Not met')
    expect(label('', 'growth', { today: '2028-01-01' })).toBe('Not met')
  })
})

describe('statusWord', () => {
  const word = (story: string, ctx: Context = TODAY) => {
    const stats = statsOf(story, ctx)
    return statusWord(statusOf(stats), stats)
  }
  it('has a word or two for each status', () => {
    expect(word(ALL)).toBe('Qualified')
    expect(word(DONE)).toBe('On track')
    expect(word(`${DONE}, quota`)).toBe('On track')
    expect(word(`${DONE}, growth not met`)).toBe('Out of reach')
    expect(word('4 in person, 2 fairs, 2 hub')).toBe('Out of reach')
    expect(word(HANNAH)).toBe('6 to go')
    expect(word('4 in person, 2 fairs, spring')).toBe('4 to go')
  })
})

describe('lineMessage', () => {
  const message = (story: string | Who, ctx: Context = TODAY, extra?: (name: string) => StampRow[]) => lineMessage(statsOf(story, ctx, extra), ctx)

  it('lists everything still to do, then when the year-end results are final', () => {
    expect(message(HANNAH)).toEqual({
      head: 'Six to go',
      sub: '1 more in-person training, 1 more fair, 1 more Hub course and 1 more Club Express event. Quota and supplier growth results final December 31.',
    })
    expect(message('', { today: '2027-01-01' })).toEqual({
      head: 'Six to go',
      sub: '4 more in-person trainings, 2 more fairs, 2 more Hub courses and both Club Express events. Quota and supplier growth results final December 31.',
    })
  })

  it('spells out how many are left and starts with a capital', () => {
    expect(message('4 in person, 2 fairs, 2 hub, spring')).toEqual({
      head: 'Three to go',
      sub: '1 more Club Express event. Quota and supplier growth results final December 31.',
    })
    expect(message('', { today: '2027-03-01' }, early)).toEqual({
      head: 'Three to go',
      sub: 'Both Club Express events. Quota and supplier growth results final December 31.',
    })
  })

  it('names only the results still to come once one is in', () => {
    expect(message('4 in person, 2 fairs, spring, quota')).toEqual({
      head: 'Three to go',
      sub: '2 more Hub courses and 1 more Club Express event. Supplier growth results final December 31.',
    })
    expect(message('4 in person, 2 fairs, spring, quota, growth')).toEqual({ head: 'Two to go', sub: '2 more Hub courses and 1 more Club Express event.' })
  })

  it('says all four are done when only year-end results are left', () => {
    expect(message(DONE)).toEqual({ head: 'All four activities done', sub: 'Quota and supplier growth results final December 31.' })
    expect(message(`${DONE}, growth`)).toEqual({ head: 'All four activities done', sub: 'Quota results final December 31.' })
  })

  it('says qualified once all six are met', () => {
    expect(message(ALL)).toEqual({ head: 'Qualified for President’s Club', sub: 'All six minimums met. See you on the trip in 2028.' })
  })

  it('says how many Club Express events were missed, without naming them', () => {
    expect(message('4 in person, 2 fairs, 2 hub')).toEqual({
      head: 'Out of reach this year',
      sub: 'Club Express takes both events, and one has passed.',
    })
    expect(message('', { today: '2027-10-15' })).toEqual({
      head: 'Out of reach this year',
      sub: 'Club Express takes both events, and both have passed.',
    })
    expect(message({ start: '2027-09-01' }).sub).toBe('Club Express takes both events, and one has passed.')
  })

  it('says so when the growth target came in not met', () => {
    expect(message(`${DONE}, quota, growth not met`)).toEqual({
      head: 'Out of reach this year',
      sub: 'The supplier growth target came in not met.',
    })
    // Still the reason after December 31: the line mustn't change for the same result.
    expect(message(`${DONE}, quota, growth not met`, { today: '2028-01-01' })).toEqual({
      head: 'Out of reach this year',
      sub: 'The supplier growth target came in not met.',
    })
  })

  it('says the year closed when the results never came', () => {
    expect(message(DONE, { today: '2028-01-01' })).toEqual({
      head: 'Out of reach this year',
      sub: 'The year closed before every minimum was met.',
    })
  })
})

describe('yearEnd', () => {
  const cell = (story: string, ctx: Context = TODAY) => yearEnd(statsOf(story, ctx))

  it('says when the results are due until one comes in', () => {
    expect(cell('')).toEqual({ head: 'Results due', sub: `December${NB}31`, seal: null })
  })

  it('shows the seal and what’s still due once one is in', () => {
    expect(cell('quota')).toEqual({ head: 'Quota hit', sub: `Growth due December${NB}31`, seal: 'quota' })
    expect(cell('growth')).toEqual({ head: 'Growth met', sub: `Quota due December${NB}31`, seal: 'growth' })
    expect(cell('quota, growth')).toEqual({ head: 'Both met', sub: 'Quota and growth', seal: 'quota' })
  })

  it('says what wasn’t met', () => {
    expect(cell('growth not met')).toEqual({ head: 'Growth not met', sub: `Quota due December${NB}31`, seal: null })
    expect(cell('quota, growth not met')).toEqual({ head: 'Quota hit', sub: 'Growth not met', seal: 'quota' })
    expect(cell('', { today: '2028-01-01' })).toEqual({ head: 'Not met', sub: 'Quota and growth', seal: null })
    expect(cell('growth', { today: '2028-01-01' })).toEqual({ head: 'Growth met', sub: 'Quota not hit', seal: 'growth' })
  })
})

describe('endorsement', () => {
  const pioneer = (name: string) => stampRow(name, 'training', DEMO_TODAY, { event: 'Pioneer solutions workshop', supplier: 'Pioneer' })

  it('gives this page’s count and where that leaves the rep, with no date', () => {
    expect(endorsement('training', recordOn(HANNAH, pioneer))).toBe(`Stamped. In person 4${NB}of${NB}4, done. 1 of 6 met.`)
  })

  it('leaves off “done” while the page is still short', () => {
    expect(endorsement('training', recordOn('2 in person', pioneer))).toBe(`Stamped. In person 3${NB}of${NB}4. 0 of 6 met.`)
    expect(endorsement('hub', recordOn('', (name) => stampRow(name, 'hub', DEMO_TODAY)))).toBe(`Stamped. Hub 1${NB}of${NB}2. 0 of 6 met.`)
  })

  it('names each page’s count its own way', () => {
    const fair = recordOn('1 fair', (name) => stampRow(name, 'fair', DEMO_TODAY, { event: 'Fall Supplier Fair' }))
    expect(endorsement('fair', fair)).toBe(`Stamped. Fairs 2${NB}of${NB}2, done. 1 of 6 met.`)
    const club = recordOn('4 in person, 2 fairs, 2 hub, spring', (name) => stampRow(name, 'club', DEMO_TODAY))
    expect(endorsement('club', club)).toBe(`Stamped. Club Express 2${NB}of${NB}2, done. All four activities done.`)
  })

  it('seals the year-end results, and says qualified when it’s the last one', () => {
    expect(endorsement('quota', statsOf(ALL))).toBe('Sealed. Qualified for President’s Club.')
    expect(endorsement('growth', statsOf(ALL))).toBe('Sealed. Qualified for President’s Club.')
    expect(endorsement('quota', statsOf('2 fairs, quota'))).toBe('Sealed. 2 of 6 met.')
    expect(endorsement('growth', statsOf('2 fairs, quota, growth'))).toBe('Sealed. 3 of 6 met.')
  })
})

describe('the wording', () => {
  it('uses curly apostrophes and no dashes or straight quotes anywhere', () => {
    const stories = ['', HANNAH, DONE, ALL, '4 in person, 2 fairs, 2 hub', '6 in person, 4 fairs, quota', `${DONE}, growth not met`]
    const days: Context[] = [{ today: '2027-01-01' }, TODAY, { today: '2027-10-15' }, { today: '2028-01-01' }]
    const words: string[] = []
    for (const story of stories) {
      for (const ctx of days) {
        const stats = statsOf(story, ctx)
        const { head, sub } = lineMessage(stats, ctx)
        const cell = yearEnd(stats)
        words.push(head, sub, statusWord(statusOf(stats), stats), resultsWhen(stats), cell.head, cell.sub)
        for (const p of Object.values(stats.progress)) words.push(progressLabel(p), needPhrase(p), endorsement(p.activity, stats))
      }
    }
    for (const text of words) expect(text).not.toMatch(/[–—'"]/)
    expect(words.some((text) => text.includes('’'))).toBe(true)
  })

  it('never names an event or a supplier', () => {
    const stats = statsOf(HANNAH)
    const words = [lineMessage(stats, TODAY).sub, ...Object.values(stats.progress).map((p) => needPhrase(p))]
    for (const text of words) expect(text).not.toMatch(/Fall|Spring|Zebra|Pioneer|workshop/)
  })
})
