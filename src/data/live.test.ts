// Tests for turning public.passport_counts rows into the passport's data:
// one stand-in stamp per count, with nothing about the event behind it.

import { describe, expect, it } from 'vitest'
import { QUOTA_DATE, clubExpress } from '../config'
import { buildModel, findRep, growthOf, repIdFromEmail } from '../lib/model'
import { repStats } from '../lib/rules'
import { countsToData, type CountsRow } from './live'

const row = (over: Partial<CountsRow> = {}): CountsRow => ({
  slug: 'ana-ruiz',
  name: 'Ana Ruiz',
  team: 'POSB',
  in_person_training: 0,
  virtual_training: 0,
  supplier_fair: 0,
  hub_training: 0,
  club_express: 0,
  club_express_fall: 0,
  quota: 0,
  growth_target_met: null,
  ...over,
})

describe('countsToData', () => {
  it('makes one stand-in stamp per count, tied to the rep by slug', () => {
    const data = countsToData([row({ in_person_training: 3, virtual_training: 2, supplier_fair: 1, hub_training: 2, club_express: 1, quota: 1 })])
    expect(data.reps).toEqual([{ rep_email: 'ana-ruiz', rep_name: 'Ana Ruiz', team: 'POSB', start_date: '' }])
    const count = (activity: string, format?: string) =>
      data.stamps.filter((s) => s.activity === activity && (format === undefined || s.format === format)).length
    expect([count('training', 'in person'), count('training', 'virtual'), count('fair'), count('hub'), count('club'), count('quota')]).toEqual([3, 2, 1, 2, 1, 1])
    expect(data.stamps.every((s) => s.rep_email === 'ana-ruiz')).toBe(true)
  })

  it('leaves out every date, supplier and place', () => {
    const data = countsToData([row({ in_person_training: 2, supplier_fair: 1, club_express: 2, quota: 1 })])
    for (const stamp of data.stamps) expect(stamp).toMatchObject({ supplier: '', date: '', location: '' })
  })

  it('gives each stand-in its own name, so none is taken for a repeat', () => {
    const data = countsToData([row({ in_person_training: 12 })])
    expect(new Set(data.stamps.map((s) => s.event)).size).toBe(12)
    const model = buildModel(data)
    expect(model.stamps).toHaveLength(12)
  })

  it('matches Club Express stamps to Fall or Spring from the view’s Fall count', () => {
    const events = (over: Partial<CountsRow>) => countsToData([row(over)]).stamps.map((s) => s.event)
    const [fall, spring] = [clubExpress('fall').title, clubExpress('spring').title]
    expect(events({ club_express: 1, club_express_fall: 1 })).toEqual([fall])
    expect(events({ club_express: 1, club_express_fall: 0 })).toEqual([spring])
    expect(events({ club_express: 2, club_express_fall: 1 })).toEqual([fall, spring])
    // An extra past the two sessions stays unmatched, so it never counts.
    expect(events({ club_express: 3, club_express_fall: 1 }).slice(0, 2)).toEqual([fall, spring])
    expect(events({ club_express: 3, club_express_fall: 1 })[2]).not.toMatch(/Fall|Spring/)
  })

  // On the Fall day a count of one could be either session, so the Fall
  // count is what tells "still on track" from "missed Spring".
  it('tells a Fall-only rep from a Spring one on the Fall day itself', () => {
    const fallDay = { today: clubExpress('fall').date }
    const clubLine = (over: Partial<CountsRow>) => {
      const model = buildModel(countsToData([row({ in_person_training: 4, supplier_fair: 2, hub_training: 2, ...over })]))
      return repStats(model, model.reps[0], fallDay)
    }
    expect(clubLine({ club_express: 1, club_express_fall: 0 }).outOfReach).not.toContain('club')
    expect(clubLine({ club_express: 1, club_express_fall: 1 }).outOfReach).toContain('club')
  })

  it('counts the quota once, however many rows the view counted', () => {
    expect(countsToData([row({ quota: 3 })]).stamps.filter((s) => s.activity === 'quota')).toHaveLength(1)
  })

  it('reads the growth target as met, not met, or not in yet', () => {
    const data = countsToData([
      row({ slug: 'a', name: 'A', growth_target_met: true }),
      row({ slug: 'b', name: 'B', growth_target_met: false }),
      row({ slug: 'c', name: 'C', growth_target_met: null }),
    ])
    expect(data.growth).toEqual([
      { rep_email: 'a', met: true },
      { rep_email: 'b', met: false },
    ])
    const model = buildModel(data)
    expect(['a', 'b', 'c'].map((slug) => growthOf(model, findRep(model, repIdFromEmail(slug))!))).toEqual([true, false, null])
  })

  it('skips rows with no slug or name, and repeats of a slug', () => {
    const data = countsToData([row({ slug: '' }), row({ name: '  ' }), row(), row({ name: 'Ana again', in_person_training: 4 })])
    expect(data.reps.map((r) => r.rep_name)).toEqual(['Ana Ruiz'])
    expect(data.stamps).toEqual([])
  })

  it('treats anything that isn’t a whole number as none', () => {
    const odd = row({ in_person_training: -2, virtual_training: 1.5, supplier_fair: Number.NaN, hub_training: '3' as unknown as number })
    expect(countsToData([odd]).stamps).toEqual([])
  })

  it('qualifies a rep with every count and a met growth target, with no dates at all', () => {
    const data = countsToData([
      row({ in_person_training: 4, virtual_training: 1, supplier_fair: 2, hub_training: 2, club_express: 2, club_express_fall: 1, quota: 1, growth_target_met: true }),
    ])
    const model = buildModel(data)
    const stats = repStats(model, model.reps[0], { today: QUOTA_DATE })
    // Twelve stamps, and the growth target counts as one more.
    expect(stats).toMatchObject({ met: 6, qualified: true, total: 13 })
  })
})
