// Tests for the smaller helpers: seeded randomness, the model, stamp looks
// and the formatters.

import { describe, expect, it } from 'vitest'
import { firstName, givenNames, initials, longDate, ordinal, plural, shortDate, stampDate, surname } from './format'
import { buildModel, findRep, repIdFromEmail, stampFrom, stampsOf, withStamps } from './model'
import { hashString, seededRandom, shuffled, unitFor } from './random'
import { repStats } from './rules'
import { stampLook } from './stamps'
import { emailOf, modelOf, repOf, repRow, sheet, stampRow, stampsFor, TODAY } from './test-helpers'

describe('the test stories', () => {
  it('read the way the brief talks', () => {
    const rows = stampsFor('Ana', '3 in-person trainings, 1 virtual, 2 fairs, 1 Hub course, Club Express Spring')
    const count = (a: string, format?: string) => rows.filter((r) => r.activity === a && (!format || r.format === format)).length
    expect([count('training', 'in person'), count('training', 'virtual'), count('fair'), count('hub'), count('club')]).toEqual([3, 1, 2, 1, 1])
    expect(stampsFor('Ana', '1 in person, fall, quota').map((r) => [r.activity, r.date])).toEqual([
      ['training', '2027-01-13'],
      ['club', '2027-10-14'],
      ['quota', '2027-10-14'],
    ])
  })
  it('throw on anything they don’t know, so a typo can’t pass a test', () => {
    expect(() => stampsFor('Ana', '2 fiars')).toThrow()
    expect(() => stampsFor('Ana', '9 fairs')).toThrow()
  })
})

describe('random', () => {
  it('gives the same sequence for the same seed', () => {
    const a = seededRandom(42)
    const b = seededRandom(42)
    expect([a(), a(), a()]).toEqual([b(), b(), b()])
  })
  it('stays in [0, 1)', () => {
    const r = seededRandom(7)
    for (let i = 0; i < 1000; i++) {
      const x = r()
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x).toBeLessThan(1)
    }
  })
  it('hashes strings stably', () => {
    expect(hashString('zebra')).toBe(hashString('zebra'))
    expect(hashString('zebra')).not.toBe(hashString('zebrA'))
    expect(unitFor('x', 1)).toBe(unitFor('x', 1))
  })
  it('shuffles without losing anything', () => {
    expect(shuffled([1, 2, 3, 4, 5], seededRandom(3)).sort()).toEqual([1, 2, 3, 4, 5])
  })
})

describe('model', () => {
  it('makes url-safe rep ids from emails', () => {
    expect(repIdFromEmail('Hannah.Kowalski@example.com')).toBe('hannah-kowalski')
    expect(repIdFromEmail('amélie.o.gagnon@example.com')).toBe('amelie-o-gagnon')
    expect(repIdFromEmail('_jo..smith_@example.com')).toBe('jo-smith')
  })

  it('names a stamp by its activity, day and event, so a room full of reps shares one', () => {
    const ana = stampFrom(stampRow('Ana', 'training', '2027-10-14', { event: 'Pioneer solutions workshop' }))
    const ben = stampFrom(stampRow('Ben', 'training', '2027-10-14', { event: 'Pioneer solutions workshop' }))
    expect(ana.id).toBe('training-2027-10-14-pioneer-solutions-workshop')
    expect(ben.id).toBe(ana.id)
    expect(stampFrom(stampRow('Ana', 'club', '2027-06-17')).id).toBe('club-2027-06-17-club-express-spring')
  })

  it('sorts reps by name and stamps by date', () => {
    const model = modelOf({ Zed: '2 fairs', Ana: '1 hub, spring' })
    expect(model.reps.map((r) => r.name)).toEqual(['Ana', 'Zed'])
    expect(model.stamps.map((s) => s.date)).toEqual(['2027-01-06', '2027-02-18', '2027-04-15', '2027-06-17'])
    expect(stampsOf(model, repOf(model, 'Zed')).map((s) => s.activity)).toEqual(['fair', 'fair'])
  })

  it('keeps the start date and gives a rep with no stamps an empty list', () => {
    const model = modelOf({ Ana: { team: 'Federal', start: '2027-06-01' } })
    expect(repOf(model, 'Ana')).toEqual({ id: 'ana', email: 'ana@example.com', name: 'Ana', team: 'Federal', start: '2027-06-01' })
    expect(stampsOf(model, repOf(model, 'Ana'))).toEqual([])
    expect(findRep(model, 'nobody')).toBeUndefined()
  })

  it('drops stamps for anyone who isn’t on the Reps tab', () => {
    const model = buildModel({ reps: [repRow('Ana')], stamps: [stampRow('Ana', 'fair', '2027-03-04'), stampRow('Ghost', 'fair', '2027-03-04')] })
    expect(model.stamps.map((s) => s.email)).toEqual([emailOf('Ana')])
  })

  it('adds stamps on Record without stamping anyone twice', () => {
    const model = modelOf({ Ana: '1 fair', Ben: '' })
    const fallFair = (name: string) => stampRow(name, 'fair', '2027-10-14', { event: 'Fall Supplier Fair' })
    const next = withStamps(model, [fallFair('Ana'), fallFair('Ben')])
    expect(repStats(next, repOf(next, 'Ana'), TODAY).progress.fair.counted).toBe(2)
    expect(repStats(next, repOf(next, 'Ben'), TODAY).progress.fair.counted).toBe(1)
    // The same stamp again changes nothing, and hands back the same model.
    expect(withStamps(next, [fallFair('Ana')])).toBe(next)
    // The original model is untouched.
    expect(repStats(model, repOf(model, 'Ana'), TODAY).progress.fair.counted).toBe(1)
  })

  it('keeps stamps in date order after Record', () => {
    const model = buildModel(sheet({ Ana: '2 fairs' }))
    const next = withStamps(model, [stampRow('Ana', 'hub', '2027-03-01')])
    expect(next.stamps.map((s) => s.date)).toEqual(['2027-02-18', '2027-03-01', '2027-04-15'])
  })
})

describe('stampLook', () => {
  // Nothing about a stamp's look comes from its supplier or event: the
  // passport only shows counts. Each kind has one look, and only the tilt
  // varies from stamp to stamp.
  it('gives every training the same look: a Royal purple circle', () => {
    const looks = Array.from({ length: 40 }, (_, i) => stampLook('training', `r${i % 3}@example.com`, `training-${i}`))
    for (const look of looks) expect(look).toMatchObject({ shape: 'circle', ink: 4 })
    expect(new Set(looks.map((l) => l.rotate)).size).toBeGreaterThan(10)
  })
  it('gives fairs, Hub courses and Club Express one look each, all different', () => {
    expect(stampLook('fair', 'a@example.com', 'f1')).toMatchObject({ shape: 'banner', ink: 2 })
    expect(stampLook('hub', 'a@example.com', 'h1')).toMatchObject({ shape: 'shield', ink: 1 })
    expect(stampLook('hub', 'b@example.com', 'h2')).toMatchObject({ shape: 'shield', ink: 1 })
    expect(stampLook('club', 'a@example.com', 'c1')).toMatchObject({ shape: 'diamond', ink: 3 })
    const kinds = (['training', 'fair', 'hub', 'club'] as const).map((a) => stampLook(a, 'a@example.com', 'x'))
    expect(new Set(kinds.map((l) => l.shape)).size).toBe(4)
    expect(new Set(kinds.map((l) => l.ink)).size).toBe(4)
  })
  it('keeps the same look and tilt for the same rep and stamp', () => {
    expect(stampLook('training', 'a@example.com', 't1')).toEqual(stampLook('training', 'a@example.com', 't1'))
  })
  it('tilts a little, never a lot', () => {
    for (let i = 0; i < 50; i++) {
      const { rotate } = stampLook('training', `r${i}@example.com`, `t${i}`)
      expect(Math.abs(rotate)).toBeLessThanOrEqual(9)
    }
  })
})

describe('format', () => {
  it('formats dates without time zone drift', () => {
    expect(shortDate('2027-10-14')).toBe('Thu, Oct 14')
    expect(longDate('2027-12-31')).toBe('December 31, 2027')
    expect(stampDate('2027-01-05')).toBe('05 JAN 2027')
  })
  it('does ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st'])
  })
  it('splits and shortens names', () => {
    expect(initials('Hannah Kowalski')).toBe('HK')
    expect(initials('Cher')).toBe('C')
    expect(firstName('Mary Ann Lee')).toBe('Mary')
    expect(givenNames('Mary Ann Lee')).toBe('Mary Ann')
    expect(surname('Mary Ann Lee')).toBe('Lee')
  })
  it('pluralizes', () => {
    expect(plural(1, 'stamp')).toBe('1 stamp')
    expect(plural(3, 'stamp')).toBe('3 stamps')
    expect(plural(2, 'Hub course')).toBe('2 Hub courses')
  })
})
