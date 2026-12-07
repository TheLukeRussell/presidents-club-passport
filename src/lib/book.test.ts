// Tests for the book's page math: ten inside pages, the covers either side,
// and spreads of 1|2, 3|4, 5|6, 7|8 and 9|10 on a wide screen: the seals on
// 7|8, then the sponsors and the checklist as the last two pages.

import { describe, expect, it } from 'vitest'
import { ACTIVITIES } from '../config'
import {
  ALL_PAGES,
  BACK_COVER,
  CHECKLIST_PAGE,
  DATA_PAGE,
  GROWTH_PAGE,
  PAGE_COUNT,
  PAGES,
  QUOTA_PAGE,
  SPONSORS_PAGE,
  pageForActivity,
  pageForView,
  pagesInView,
  parsePage,
  viewCount,
  viewForPage,
  viewLabel,
} from './book'

describe('book', () => {
  it('has ten inside pages between the covers', () => {
    expect(PAGE_COUNT).toBe(10)
    expect(PAGE_COUNT % 2).toBe(0)
    expect(BACK_COVER).toBe(11)
    expect(ALL_PAGES).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    expect(PAGES.map((p) => p.page)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect([DATA_PAGE, QUOTA_PAGE, GROWTH_PAGE, SPONSORS_PAGE, CHECKLIST_PAGE]).toEqual([2, 7, 8, 9, 10])
  })

  it('gives each activity its own page, then the two seals, then the sponsors and the checklist last', () => {
    expect(Object.fromEntries(ACTIVITIES.map((a) => [a, pageForActivity(a)]))).toEqual({ training: 3, fair: 4, hub: 5, club: 6, quota: 7, growth: 8 })
    expect(PAGES.map((p) => p.name)).toEqual([
      'Inside cover',
      'Data page',
      'Supplier trainings',
      'Supplier fairs',
      'Hub training',
      'Club Express',
      'Quota seal',
      'Growth target seal',
      'Sponsoring suppliers',
      'President’s Club checklist',
    ])
  })

  it('reads the page from the url and falls back to the cover', () => {
    expect(parsePage('4')).toBe(4)
    expect(parsePage('10')).toBe(10)
    expect(parsePage('11')).toBe(BACK_COVER)
    expect(parsePage(null)).toBe(0)
    expect(parsePage('0')).toBe(0)
    expect(parsePage('12')).toBe(0)
    expect(parsePage('-1')).toBe(0)
    expect(parsePage('2.5')).toBe(0)
    expect(parsePage('nope')).toBe(0)
  })

  it('counts views, both covers included', () => {
    expect(viewCount(true)).toBe(7)
    expect(viewCount(false)).toBe(12)
  })

  it('maps pages to spreads and back', () => {
    expect(ALL_PAGES.map((p) => viewForPage(p, true))).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6])
    expect([0, 1, 2, 3, 4, 5, 6].map((v) => pageForView(v, true))).toEqual([0, 2, 3, 5, 7, 9, 11])
    expect(viewForPage(7, false)).toBe(7)
    expect(pageForView(8, false)).toBe(8)
  })

  it('lands every page back in a view that shows it', () => {
    for (const spread of [true, false]) {
      for (const page of ALL_PAGES) expect(pagesInView(viewForPage(page, spread), spread), `${page} ${spread}`).toContain(page)
      for (let view = 0; view < viewCount(spread); view++) expect(viewForPage(pageForView(view, spread), spread)).toBe(view)
    }
  })

  it('lists what is showing, with the closed book at both ends and the seals facing each other', () => {
    expect(pagesInView(0, true)).toEqual([null, 0])
    expect(pagesInView(1, true)).toEqual([1, 2])
    expect(pagesInView(2, true)).toEqual([3, 4])
    expect(pagesInView(3, true)).toEqual([5, 6])
    expect(pagesInView(4, true)).toEqual([QUOTA_PAGE, GROWTH_PAGE])
    expect(pagesInView(5, true)).toEqual([SPONSORS_PAGE, CHECKLIST_PAGE])
    expect(pagesInView(6, true)).toEqual([BACK_COVER, null])
    expect(pagesInView(2, false)).toEqual([2])
  })

  it('labels the view for screen readers', () => {
    expect(viewLabel(0, true)).toBe('Cover')
    expect(viewLabel(1, true)).toBe('Pages 1 and 2 of 10')
    expect(viewLabel(5, true)).toBe('Pages 9 and 10 of 10')
    expect(viewLabel(6, true)).toBe('Back cover')
    expect(viewLabel(0, false)).toBe('Cover')
    expect(viewLabel(3, false)).toBe('Supplier trainings, page 3 of 10')
    expect(viewLabel(9, false)).toBe('Sponsoring suppliers, page 9 of 10')
    // Short enough to stay on one line in a phone's page bar.
    expect(viewLabel(10, false)).toBe('Checklist, page 10 of 10')
    expect(viewLabel(7, false)).toBe('Quota seal, page 7 of 10')
    expect(viewLabel(8, false)).toBe('Growth target seal, page 8 of 10')
    expect(viewLabel(11, false)).toBe('Back cover')
  })
})
