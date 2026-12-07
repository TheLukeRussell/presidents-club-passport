// Each kind of stamp has its own emblem and name, and nothing about the event
// behind it: no supplier, date or place. Rendered to plain markup, so no
// browser is needed.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Stamp as StampData } from '../../lib/model'
import { Stamp } from './Stamp'

const draw = (activity: StampData['activity'], id = `${activity}-1`) =>
  renderToStaticMarkup(
    createElement(Stamp, {
      // A real stamp's event, supplier and date are here on purpose: none of
      // them may come out in the drawing.
      stamp: { id, activity, event: 'Zebra solutions workshop', supplier: 'Zebra', date: '2026-08-04', format: 'in person', location: 'Greenville' } as unknown as StampData,
      repEmail: 'ana.lee@example.com',
    }),
  )

describe('Stamp', () => {
  it.each([
    ['training', ['TRAINING']],
    ['fair', ['SUPPLIER FAIR']],
    ['hub', ['HUB COURSE']],
    ['club', ['CLUB EXPRESS']],
  ] as const)('draws a %s stamp with its own emblem and name', (activity, words) => {
    const svg = draw(activity)
    expect(svg).toContain('class="stamp__icon"')
    // The emblem has real drawing in it, not an empty group.
    expect(svg).toMatch(/class="stamp__icon"[^>]*><(path|rect|circle)\b/)
    for (const word of words) expect(svg).toContain(`>${word}</text>`)
    expect(svg).not.toMatch(/Zebra|workshop|Greenville|2026|Aug/i)
  })

  it('gives each kind a different emblem', () => {
    const emblem = (svg: string) => svg.match(/class="stamp__icon"[^>]*>(.*?)<\/g>/)?.[1]
    const emblems = (['training', 'fair', 'hub', 'club'] as const).map((a) => emblem(draw(a)))
    expect(new Set(emblems).size).toBe(4)
  })

  it('draws a training the same way, in person or virtual', () => {
    const inPerson = draw('training', 'same')
    const virtual = renderToStaticMarkup(
      createElement(Stamp, { stamp: { id: 'same', activity: 'training', event: '', supplier: '', date: '', format: 'virtual', location: '' } as unknown as StampData, repEmail: 'ana.lee@example.com' }),
    )
    expect(virtual).toBe(inPerson)
  })
})
