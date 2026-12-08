// The importer's reading and planning, without a database: how a
// contributor's sheet is read into one row per rep, and what importing it
// would change.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  contentKey,
  fieldFor,
  KINDS,
  parseColumnMap,
  parseCount,
  parseMet,
  parseTeam,
  planImport,
  planIsEmpty,
  planVoid,
  readRows,
  type ColumnMap,
  type CurrentState,
  type ImportMeta,
  type Kind,
  type ReadResult,
} from './imports'
import type { Cell } from './xlsx'
import { readXlsx, UnreadableCell } from './xlsx'

const STANDARD: ColumnMap = { contributor: 'fairs-team', columns: {} }
const read = (grid: Cell[][], map = STANDARD) => {
  const result = readRows(grid, map)
  if (typeof result === 'string') throw new Error(result)
  return result
}
const sums = (over: Partial<Record<Kind, number>> = {}) => ({ ...Object.fromEntries(KINDS.map((k) => [k, 0])), ...over }) as Record<Kind, number>
const META: ImportMeta = { contributor: 'fairs-team', fileName: 'fairs.xlsx', fileSha256: 'a'.repeat(64), contentSha256: 'b'.repeat(64), asOf: '2027-08-08', updateNames: false }

describe('cell values', () => {
  it('reads counts the ways people write them', () => {
    expect([null, '', ' ', 0, 3, '2', ' 4 ', '-1', '+2'].map(parseCount)).toEqual([0, 0, 0, 0, 3, 2, 4, -1, 2])
    expect(['X', 'x', 'Yes', 'y', '✓', 'TRUE', true, 'attended'].map(parseCount)).toEqual([1, 1, 1, 1, 1, 1, 1, 1])
    expect(['No', 'n', '-', '—', false, 'none'].map(parseCount)).toEqual([0, 0, 0, 0, 0, 0])
    expect(parseCount(1.5)).toMatch(/isn’t a whole number/)
    expect(parseCount('two')).toMatch(/“two” isn’t a number or a yes/)
  })

  it('reads the growth target as met, not met, or not in this file', () => {
    expect(['Met', 'yes', 'Y', 'TRUE', 1, true, 'x', 'Achieved'].map(parseMet)).toEqual([true, true, true, true, true, true, true, true])
    expect(['Not met', 'NOT  MET', 'no', 0, false, 'missed'].map(parseMet)).toEqual([false, false, false, false, false, false])
    expect([null, '', '  '].map(parseMet)).toEqual([null, null, null])
    expect(parseMet('maybe')).toMatch(/isn’t Met or Not met/)
    expect(parseMet(2)).toMatch(/isn’t met or not met/)
  })

  it('spells teams the way the standings do, and flags one it doesn’t know', () => {
    expect([parseTeam('posb'), parseTeam(' NetSec '), parseTeam(null), parseTeam('')]).toEqual(['POSB', 'NetSec', null, null])
    expect(parseTeam('Comms')).toEqual({ unknown: 'Comms' })
  })
})

describe('column maps', () => {
  it('matches standard headers whatever the case and punctuation, and numbered copies', () => {
    expect(fieldFor('In-person trainings', STANDARD)).toBe('in_person_training')
    expect(fieldFor('IN_PERSON_TRAININGS', STANDARD)).toBe('in_person_training')
    expect(fieldFor('Supplier fair 2', STANDARD)).toBe('supplier_fair')
    expect(fieldFor('E-mail', STANDARD)).toBe('email')
    expect(fieldFor('Club Express Spring', STANDARD)).toBe('club_express_spring')
    // A year isn't a numbered copy.
    expect(fieldFor('Fairs 2027', STANDARD)).toBeNull()
    expect(fieldFor('Notes', STANDARD)).toBeNull()
    expect(fieldFor(null, STANDARD)).toBeNull()
  })

  it('lets a contributor’s map name their own headers, ahead of the standard ones', () => {
    const map = parseColumnMap({ label: 'Fairs team', columns: { supplier_fair: ['Booth visits'], email: 'Work email' } }, 'fairs-team')
    if (typeof map === 'string') throw new Error(map)
    expect(map).toEqual({ contributor: 'fairs-team', label: 'Fairs team', sheet: undefined, columns: { supplier_fair: ['Booth visits'], email: ['Work email'] } })
    expect(fieldFor('Booth visits', map)).toBe('supplier_fair')
    expect(fieldFor('Booth visits 2', map)).toBe('supplier_fair')
    expect(fieldFor('Work email', map)).toBe('email')
    expect(fieldFor('Email', map)).toBe('email')
  })

  it('refuses a map with a typo, saying what it knows', () => {
    expect(parseColumnMap({ columns: { supplier_fairs: ['x'] } }, 'fairs-team')).toMatch(/names “supplier_fairs”, which isn’t a column it knows/)
    expect(parseColumnMap({ colums: {} }, 'fairs-team')).toMatch(/has “colums”, which it doesn’t know/)
    expect(parseColumnMap({ columns: { quota: [3] } }, 'fairs-team')).toMatch(/should be a header name or a list/)
    expect(parseColumnMap({}, 'Fairs Team')).toMatch(/isn’t a contributor name/)
    expect(parseColumnMap(undefined, 'fairs-team')).toEqual({ contributor: 'fairs-team', columns: {} })
  })
})

describe('readRows', () => {
  it('finds the header under a title, sums numbered columns, and reads each rep', () => {
    const result = read([
      ['Fairs tracker 2027'],
      [],
      ['Email', 'First name', 'Last name', 'Team', 'Supplier fair 1', 'Supplier fair 2', 'Club Express Fall', 'Notes'],
      ['Ana.Lee@Example.com ', 'Ana', 'Lee', 'posb', 'X', 'X', 'Yes', 'great booth'],
      ['ben.cho@example.com', 'Ben', 'Cho', null, 1, null, null],
      [],
      ['cy.park@example.com', 'Cy', 'Park', 'NetSec', 0, 0, 'No'],
    ])
    expect(result.headerLine).toBe(3)
    expect(result.ignored).toEqual(['Notes'])
    expect(result.columns.map((c) => c.field)).toEqual(['email', 'first_name', 'last_name', 'team', 'supplier_fair', 'supplier_fair', 'club_express_fall'])
    expect(result.rows).toEqual([
      { line: 4, email: 'ana.lee@example.com', name: 'Ana Lee', team: 'POSB', amounts: { supplier_fair: 2, club_express_fall: 1 }, growth: null },
      { line: 5, email: 'ben.cho@example.com', name: 'Ben Cho', team: null, amounts: { supplier_fair: 1 }, growth: null },
      { line: 7, email: 'cy.park@example.com', name: 'Cy Park', team: 'NetSec', amounts: {}, growth: null },
    ])
    expect(result.skipped).toEqual([])
  })

  it('leaves out a row with a bad value, whole, and says which cell', () => {
    const result = read([
      ['Email', 'Name', 'Hub courses', 'Quota', 'Growth target'],
      ['ana@example.com', 'Ana Lee', 'two', '', ''],
      ['ben@example.com', 'Ben Cho', 1, 2, ''],
      ['cy@example.com', 'Cy Park', 1, '', 'maybe'],
      ['dee@example.com', 'Dee Fox', 60, '', ''],
      ['eve@example.com', 'Eve Ng', -1, 'yes', 'Met'],
    ])
    expect(result.skipped).toEqual([
      'Row 2 (ana@example.com): Hub courses: “two” isn’t a number or a yes. Nothing from this row was read.',
      'Row 3 (ben@example.com): Quota is 2, but it’s one at most (or -1 to take one back). Nothing from this row was read.',
      'Row 4 (cy@example.com): Growth target: “maybe” isn’t Met or Not met. Nothing from this row was read.',
      'Row 5 (dee@example.com): Hub courses is 60, more than any one file should add. Nothing from this row was read.',
    ])
    expect(result.rows).toEqual([{ line: 6, email: 'eve@example.com', name: 'Eve Ng', team: null, amounts: { hub_training: -1, quota: 1 }, growth: true }])
  })

  it('leaves out a row with no email, a bad one, or a repeat, and notes an unknown team', () => {
    const result = read([
      ['Email', 'Name', 'Team', 'Supplier fairs'],
      ['', 'No One', 'POSB', 1],
      ['not an email', 'Bad', 'POSB', 1],
      ['ana@example.com', 'Ana Lee', 'Comms', 1],
      ['ANA@example.com', 'Ana Again', 'POSB', 1],
    ])
    expect(result.skipped).toEqual([
      'Row 2: no email',
      'Row 3: “not an email” isn’t an email address it can use',
      'Row 5: ana@example.com is already on row 4, so this row is left out. One row per rep in a file.',
    ])
    expect(result.notes).toEqual(['Row 4: team “Comms” isn’t one of Communications, POSB, NetSec, Cisco, Federal, so it’s left as it is'])
    expect(result.rows).toEqual([{ line: 4, email: 'ana@example.com', name: 'Ana Lee', team: null, amounts: { supplier_fair: 1 }, growth: null }])
  })

  it('needs an email column, and only one of each single column', () => {
    expect(readRows([['Name', 'Fairs'], ['Ana', 1]], STANDARD)).toMatch(/No email column in the first 20 rows/)
    expect(readRows([['Email', 'E-mail', 'Fairs']], STANDARD)).toMatch(/More than one column reads as email: “Email” and “E-mail”/)
  })

  it('reads a real Excel file end to end', async () => {
    const book = await readXlsx(new Uint8Array(readFileSync(fileURLToPath(new URL('./fixtures/xlsxwriter.xlsx', import.meta.url)))))
    const result = read(book.rows)
    expect(result.headerLine).toBe(3)
    expect(result.ignored).toEqual(['Notes', 'Date'])
    expect(result.rows.map((r) => [r.email, r.name, r.team, r.amounts])).toEqual([
      ['ana.lee@example.com', 'Ana Lee', 'POSB', { supplier_fair: 2 }],
      ['ben.cho@example.com', 'Ben Cho', 'NetSec', { supplier_fair: 3 }],
      ['cy.park@example.com', 'Cy Park', null, {}],
    ])
  })
})

describe('reading values and headers it used to get wrong', () => {
  it('reads "2.0" and a typographic minus as whole numbers', () => {
    expect(parseCount('2.0')).toBe(2)
    expect(parseCount('−1')).toBe(-1)
    expect(parseCount('–1')).toBe(-1)
    expect(parseCount('2.5')).toMatch(/isn’t a number or a yes/)
  })

  it('treats a placeholder growth result as not reported, not as a bad row', () => {
    for (const placeholder of ['-', 'N/A', 'n/a', 'TBD', 'Pending', 'Not yet']) expect(parseMet(placeholder)).toBeNull()
    expect(parseMet('Not met')).toBe(false)
  })

  it('refuses a total column next to its numbered parts, which would count twice', () => {
    const result = readRows([['Email', 'Name', 'Supplier fair 1', 'Supplier fair 2', 'Supplier fairs'], ['a@example.com', 'A', 1, 1, 2]], STANDARD)
    expect(result).toMatch(/“Supplier fair 1”, “Supplier fair 2”, “Supplier fairs” all read as Supplier fairs/)
    // Two names for the same count are refused too.
    expect(readRows([['Email', 'Name', 'Fairs', 'Supplier fairs'], ['a@example.com', 'A', 1, 1]], STANDARD)).toMatch(/all read as Supplier fairs/)
    // Numbered columns alone are added up.
    expect(read([['Email', 'Name', 'Fair 1', 'Fair 2'], ['a@example.com', 'A', 1, 1]]).rows[0].amounts).toEqual({ supplier_fair: 2 })
  })

  it('leaves out a row with a cell the reader couldn’t read, and says why', () => {
    const result = read([
      ['Email', 'Name', 'Supplier fairs', 'Growth target'],
      ['a@example.com', 'A', new UnreadableCell('#N/A', 'VLOOKUP(A2,Fairs!A:B,2,0)'), 'Met'],
      ['b@example.com', 'B', new UnreadableCell(null, 'SUM(C2:C9)'), ''],
      ['c@example.com', 'C', 2, ''],
    ])
    expect(result.rows.map((r) => r.email)).toEqual(['c@example.com'])
    expect(result.skipped).toEqual([
      'Row 2 (a@example.com): Supplier fairs: the cell shows #N/A. Nothing from this row was read.',
      'Row 3 (b@example.com): Supplier fairs: the cell is a formula with no saved result (open the file in Excel, save it, and import it again). Nothing from this row was read.',
    ])
  })

  it('calls out headers it doesn’t read that look like counts', () => {
    const result = read([['Email', 'Name', 'Quota (Y/N)', '# of supplier fairs', 'Hub courses completed', 'Region'], ['a@example.com', 'A', 'Y', 2, 1, 'East']])
    expect(result.lookalikes).toEqual(['Quota (Y/N)', '# of supplier fairs', 'Hub courses completed'])
    expect(result.ignored).toEqual([...result.lookalikes, 'Region'])
  })
})

describe('contentKey', () => {
  it('is the same for the same numbers, whatever the order or the names', () => {
    const a = read([['Email', 'Name', 'Fairs'], ['a@example.com', 'A', 1], ['b@example.com', 'B', 2]])
    const b = read([['Email', 'Name', 'Fairs'], ['b@example.com', 'Bee', 2], ['a@example.com', 'Ay', 1]])
    const c = read([['Email', 'Name', 'Fairs'], ['a@example.com', 'A', 1], ['b@example.com', 'B', 3]])
    expect(contentKey(a.rows)).toBe(contentKey(b.rows))
    expect(contentKey(a.rows)).not.toBe(contentKey(c.rows))
  })

  it('sorts by plain character order, so every computer gets the same key', () => {
    // localeCompare in Danish puts "aa" after "z"; the key mustn't care.
    const rows = read([['Email', 'Name', 'Fairs'], ['zoe@example.com', 'Z', 1], ['aaron@example.com', 'A', 1]]).rows
    expect(contentKey(rows).split('\n').map((line) => line.split('|')[0])).toEqual(['aaron@example.com', 'zoe@example.com'])
  })
})

describe('planImport', () => {
  // The two Club Express sessions in date order: Spring (June 17), already
  // past on the demo's today, then Fall (October 14), the demo's today.
  const file = (rows: Cell[][]): ReadResult => read([['Email', 'Name', 'Team', 'In-person trainings', 'Supplier fairs', 'Quota', 'Club Express Spring', 'Club Express Fall', 'Growth target'], ...rows])
  const state: CurrentState = {
    reps: [
      { email: 'ana@example.com', name: 'Ana Lee', team: 'POSB' },
      { email: 'ben@example.com', name: 'Ben Cho', team: null },
    ],
    // Ana once had a correction take her fairs below zero, and has the quota.
    sums: [{ email: 'ana@example.com', sums: sums({ in_person_training: 3, supplier_fair: -1, quota: 1 }) }],
    growth: [{ email: 'ana@example.com', met: true, reported_on: '2027-08-01' }],
    imports: [
      { id: 'i1', contributor: 'fairs-team', file_name: 'old.xlsx', file_sha256: 'f'.repeat(64), content_sha256: 'c'.repeat(64), as_of: '2027-07-01', imported_at: '2027-07-01T12:00:00Z', voided_at: null },
      { id: 'i2', contributor: 'fairs-team', file_name: 'void.xlsx', file_sha256: 'e'.repeat(64), content_sha256: 'b'.repeat(64), as_of: '2027-07-02', imported_at: '2027-07-02T12:00:00Z', voided_at: '2027-07-03T12:00:00Z' },
    ],
  }

  it('adds new reps, sets teams, adds counts from the raw sums, and builds the payload', () => {
    const plan = planImport(
      file([
        ['ana@example.com', 'Ana Lee-Park', 'NetSec', 1, 2, 1, '', '', ''],
        ['ben@example.com', '', 'Cisco', '', 1, '', 'yes', '', ''],
        ['cy@example.com', 'Cy Park', 'Federal', 4, '', '', '', '', ''],
      ]),
      state,
      META,
    )
    expect(plan.newReps).toEqual([{ email: 'cy@example.com', name: 'Cy Park', team: 'Federal' }])
    expect(plan.changedReps).toEqual([
      { email: 'ana@example.com', set: { team: 'NetSec' }, was: { team: 'POSB' } },
      { email: 'ben@example.com', set: { team: 'Cisco' }, was: { team: null } },
    ])
    // Names stay as they are unless asked.
    expect(plan.nameDifferences).toEqual([{ email: 'ana@example.com', file: 'Ana Lee-Park', database: 'Ana Lee' }])
    expect(plan.counts).toEqual([
      // Fairs were -1 underneath, so +2 shows 0 → 1. The quota was had already.
      { email: 'ana@example.com', name: 'Ana Lee-Park', changes: [{ kind: 'in_person_training', before: 3, after: 4 }, { kind: 'supplier_fair', before: 0, after: 1 }] },
      { email: 'ben@example.com', name: 'Ben Cho', changes: [{ kind: 'supplier_fair', before: 0, after: 1 }, { kind: 'club_express_spring', before: 0, after: 1 }] },
      { email: 'cy@example.com', name: 'Cy Park', changes: [{ kind: 'in_person_training', before: 0, after: 4 }] },
    ])
    // Ana's +2 brings her fairs back above zero, so nothing is left short.
    expect(plan.belowZero).toEqual([])
    expect(plan.totals).toMatchObject({ in_person_training: 5, supplier_fair: 3, quota: 1, club_express_spring: 1 })
    expect(plan.payload).toEqual({
      contributor: 'fairs-team',
      file_name: 'fairs.xlsx',
      file_sha256: 'a'.repeat(64),
      content_sha256: 'b'.repeat(64),
      as_of: '2027-08-08',
      row_count: 3,
      reps: [
        { email: 'ana@example.com', name: null, team: 'NetSec' },
        { email: 'ben@example.com', name: null, team: 'Cisco' },
        { email: 'cy@example.com', name: 'Cy Park', team: 'Federal' },
      ],
      contributions: [
        { email: 'ana@example.com', kind: 'in_person_training', amount: 1 },
        { email: 'ana@example.com', kind: 'supplier_fair', amount: 2 },
        { email: 'ana@example.com', kind: 'quota', amount: 1 },
        { email: 'ben@example.com', kind: 'supplier_fair', amount: 1 },
        { email: 'ben@example.com', kind: 'club_express_spring', amount: 1 },
        { email: 'cy@example.com', kind: 'in_person_training', amount: 4 },
      ],
      growth: [],
    })
    expect(planIsEmpty(plan)).toBe(false)
  })

  it('updates names only when asked', () => {
    const plan = planImport(file([['ana@example.com', 'Ana Lee-Park', '', '', '', '', '', '', '']]), state, { ...META, updateNames: true })
    expect(plan.changedReps).toEqual([{ email: 'ana@example.com', set: { name: 'Ana Lee-Park' }, was: { name: 'Ana Lee' } }])
    expect(plan.payload.reps).toEqual([{ email: 'ana@example.com', name: 'Ana Lee-Park', team: null }])
  })

  it('leaves out a new rep with no name, and a session credited before its day', () => {
    const plan = planImport(
      file([
        ['new@example.com', '', '', 1, '', '', '', '', ''],
        ['ana@example.com', '', '', '', '', '', '', 'yes', ''],
        ['ben@example.com', '', '', '', '', '', 'yes', '', ''],
      ]),
      state,
      { ...META, asOf: '2027-06-01' },
    )
    expect(plan.skipped).toEqual([
      'Row 2 (new@example.com): a new rep with no name, so this row is left out. Add first and last name.',
      'Row 3 (ana@example.com): Club Express Fall is on 2027-10-14, after this file’s date (2027-06-01). Nothing from this row was read.',
      'Row 4 (ben@example.com): Club Express Spring is on 2027-06-17, after this file’s date (2027-06-01). Nothing from this row was read.',
    ])
    expect(plan.payload.row_count).toBe(0)
    expect(planIsEmpty(plan)).toBe(true)
  })

  it('reports growth results: new, taken away, and too old to count', () => {
    const takeAway = planImport(file([['ana@example.com', '', '', '', '', '', '', '', 'Not met'], ['ben@example.com', '', '', '', '', '', '', '', 'Met']]), state, META)
    expect(takeAway.growth).toEqual([
      { email: 'ana@example.com', met: false, was: true, counts: true },
      { email: 'ben@example.com', met: true, was: null, counts: true },
    ])
    expect(takeAway.payload.growth).toEqual([
      { email: 'ana@example.com', met: false },
      { email: 'ben@example.com', met: true },
    ])
    // Reported before the result already in: kept on record, but won't count.
    const older = planImport(file([['ana@example.com', '', '', '', '', '', '', '', 'Not met']]), state, { ...META, asOf: '2027-07-15' })
    expect(older.growth).toEqual([{ email: 'ana@example.com', met: false, was: true, counts: false }])
    // The same result again changes nothing.
    const same = planImport(file([['ana@example.com', '', '', '', '', '', '', '', 'Met']]), state, META)
    expect(same.growth).toEqual([])
    expect(same.payload.growth).toEqual([{ email: 'ana@example.com', met: true }])
  })

  it('flags a correction that takes a total below zero, even when the passport shows no change', () => {
    const plan = planImport(
      file([
        // Ben has no fairs to take away; Ana's are already -1 underneath.
        ['ben@example.com', '', '', '', -1, '', '', '', ''],
        ['ana@example.com', '', '', '', -1, -1, '', '', ''],
      ]),
      state,
      META,
    )
    expect(plan.counts).toEqual([{ email: 'ana@example.com', name: 'Ana Lee', changes: [{ kind: 'quota', before: 1, after: 0 }] }])
    expect(plan.belowZero).toEqual([
      { email: 'ben@example.com', kind: 'supplier_fair', total: -1 },
      { email: 'ana@example.com', kind: 'supplier_fair', total: -2 },
    ])
  })

  it('refuses a Club Express -1 dated before the session, the same as the database', () => {
    const plan = planImport(file([['ana@example.com', '', '', '', '', '', -1, '', '']]), state, { ...META, asOf: '2027-06-01' })
    expect(plan.skipped).toEqual(['Row 2 (ana@example.com): Club Express Spring is on 2027-06-17, after this file’s date (2027-06-01). Nothing from this row was read.'])
    expect(plan.payload.contributions).toEqual([])
  })

  it('notes a quota said twice, and warns about a -1 that takes nothing away', () => {
    // Ana has the quota already (a sum of 1). Another yes keeps it at one.
    const twice = planImport(file([['ana@example.com', '', '', '', '', 'yes', '', '', '']]), state, META)
    expect(twice.once).toEqual([{ email: 'ana@example.com', kind: 'quota', note: 'already' }])
    expect(twice.counts).toEqual([])
    // With two yeses underneath, a -1 leaves one: the passport doesn't change.
    const doubled: CurrentState = { ...state, sums: [{ email: 'ana@example.com', sums: sums({ quota: 2 }) }] }
    const back = planImport(file([['ana@example.com', '', '', '', '', -1, '', '', '']]), doubled, META)
    expect(back.once).toEqual([{ email: 'ana@example.com', kind: 'quota', note: 'still' }])
    expect(back.counts).toEqual([])
    // A -1 that does take it away needs no note.
    expect(planImport(file([['ana@example.com', '', '', '', '', -1, '', '', '']]), state, META).once).toEqual([])
  })

  it('spots the same file, and the same numbers sent again unless that file was voided', () => {
    const rows = file([['ana@example.com', '', '', 1, '', '', '', '', '']])
    expect(planImport(rows, state, { ...META, fileSha256: 'f'.repeat(64) }).alreadyImported?.id).toBe('i1')
    expect(planImport(rows, state, { ...META, contentSha256: 'c'.repeat(64) }).repeatOf?.id).toBe('i1')
    // i2 has the same content fingerprint as META, but it was voided.
    expect(planImport(rows, state, META).repeatOf).toBeNull()
  })
})

describe('planVoid', () => {
  it('takes a file’s amounts out of the raw sums, the way the tally would', () => {
    const current = [
      { email: 'ana@example.com', sums: sums({ supplier_fair: 3, quota: 2 }) },
      { email: 'ben@example.com', sums: sums({ hub_training: 1 }) },
    ]
    const { counts, belowZero } = planVoid(
      [
        { email: 'ana@example.com', name: 'Ana Lee', kind: 'supplier_fair', amount: 2 },
        // Two files said "Quota: yes", so voiding one leaves it.
        { email: 'ana@example.com', name: 'Ana Lee', kind: 'quota', amount: 1 },
        { email: 'ben@example.com', name: 'Ben Cho', kind: 'hub_training', amount: 2 },
      ],
      current,
    )
    expect(counts).toEqual([
      { email: 'ana@example.com', name: 'Ana Lee', changes: [{ kind: 'supplier_fair', before: 3, after: 1 }] },
      { email: 'ben@example.com', name: 'Ben Cho', changes: [{ kind: 'hub_training', before: 1, after: 0 }] },
    ])
    // Ben's Hub total was 1 only because a later -1 corrected this file's 2:
    // once it stops counting, that -1 leaves him short.
    expect(belowZero).toEqual([{ email: 'ben@example.com', kind: 'hub_training', total: -1 }])
  })
})

describe('the template contributors fill in', () => {
  const template = async (sheet?: string) =>
    readXlsx(new Uint8Array(readFileSync(fileURLToPath(new URL('../../templates/passport-import-template.xlsx', import.meta.url)))), sheet)

  it('has a header for every count, the growth target and who the rep is, and nothing else', async () => {
    const book = await template()
    expect(book.sheet).toBe('Passport import')
    const result = read(book.rows)
    expect(result.ignored).toEqual([])
    expect(result.columns.map((c) => c.field)).toEqual(['email', 'first_name', 'last_name', 'team', ...KINDS.filter((k) => k !== 'club_express_fall' && k !== 'club_express_spring' && k !== 'quota'), 'club_express_fall', 'club_express_spring', 'quota', 'growth_target'])
    // Its first sheet is only the header, so nobody imports example rows.
    expect(result.rows).toEqual([])
  })

  it('reads its example the way its instructions say', async () => {
    const result = read((await template('Example')).rows)
    expect(result.skipped).toEqual([])
    expect(result.rows.map((r) => [r.email, r.name, r.team, r.amounts])).toEqual([
      ['jo.park@example.com', 'Jo Park', 'POSB', { in_person_training: 2, supplier_fair: 1, club_express_fall: 1 }],
      ['sam.lee@example.com', null, null, { virtual_training: 1, hub_training: 2 }],
      ['ana.ruiz@example.com', null, 'NetSec', { in_person_training: -1 }],
    ])
  })
})
