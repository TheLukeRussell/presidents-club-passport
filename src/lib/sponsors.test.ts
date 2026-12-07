// Tests for the sponsors file: what's kept, what's skipped, and the order
// the page shows them in.

import { describe, expect, it } from 'vitest'
import file from '../data/sponsors.json'
import { byTier, cleanSponsors, TIERS } from './sponsors'

describe('cleanSponsors', () => {
  it('keeps a name, a tier and a logo path, tidied', () => {
    expect(cleanSponsors({ sponsors: [{ name: ' Acme ', tier: 'Gold', logo: '/sponsors/acme.svg' }] })).toEqual([
      { name: 'Acme', tier: 'Gold', logo: 'sponsors/acme.svg' },
    ])
  })

  it('shows a name tile when there’s no logo yet', () => {
    expect(cleanSponsors({ sponsors: [{ name: 'Acme', tier: 'Silver' }] })).toEqual([{ name: 'Acme', tier: 'Silver', logo: '' }])
  })

  it('skips anything without a name or a known tier', () => {
    const list = [{ name: '', tier: 'Gold' }, { name: 'Acme', tier: 'Bronze' }, { tier: 'Gold' }, null, 'Acme', { name: 'Kept', tier: 'Platinum', logo: 4 }]
    expect(cleanSponsors({ sponsors: list })).toEqual([{ name: 'Kept', tier: 'Platinum', logo: '' }])
  })

  it('gives nothing for a file that isn’t shaped right', () => {
    expect(cleanSponsors(null)).toEqual([])
    expect(cleanSponsors({})).toEqual([])
    expect(cleanSponsors({ sponsors: 'Acme' })).toEqual([])
  })
})

describe('byTier', () => {
  it('puts Platinum first, keeps the file’s order within a tier, and drops empty tiers', () => {
    const sponsors = cleanSponsors({
      sponsors: [
        { name: 'S1', tier: 'Silver' },
        { name: 'P1', tier: 'Platinum' },
        { name: 'S2', tier: 'Silver' },
      ],
    })
    expect(byTier(sponsors).map(([tier, list]) => [tier, list.map((s) => s.name)])).toEqual([
      ['Platinum', ['P1']],
      ['Silver', ['S1', 'S2']],
    ])
  })
})

describe('the sponsors file', () => {
  it('comes through clean, with every tier on the page', () => {
    const sponsors = cleanSponsors(file)
    expect(sponsors).toHaveLength(file.sponsors.length)
    expect(byTier(sponsors).map(([tier]) => tier)).toEqual([...TIERS])
  })
})
