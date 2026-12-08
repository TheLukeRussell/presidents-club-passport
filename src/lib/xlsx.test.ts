// The .xlsx reader, against workbooks made by three different writers
// (xlsxwriter, openpyxl and LibreOffice, see src/lib/fixtures/), so it isn't
// tuned to one. Fake reps only.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { decodeXml, readXlsx, XlsxError } from './xlsx'

const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))))

describe('readXlsx', () => {
  it('reads shared strings, numbers, formulas, booleans, rich text and gaps (xlsxwriter)', async () => {
    const book = await readXlsx(fixture('xlsxwriter.xlsx'))
    expect(book.sheet).toBe('Fairs FY27')
    expect(book.sheets).toEqual(['Fairs FY27', 'Notes'])
    expect(book.rows[0][0]).toBe('Supplier fairs tracker')
    // Row 2 is empty, and keeps its place.
    expect(book.rows[1]).toEqual([])
    expect(book.rows[2]).toEqual(['Email', 'First name', 'Last name', 'Team', 'Supplier fair 1', 'Supplier fair 2', 'Notes', 'Date'])
    expect(book.rows[3].slice(0, 7)).toEqual(['ana.lee@example.com', 'Ana', 'Lee', 'POSB', 'X', 'X', 'R&D <booth> "café"'])
    // A date is Excel's day number: the importer never needs dates from cells.
    expect(book.rows[3][7]).toBe(46357)
    // A formula's cached result, and TRUE.
    expect(book.rows[4]).toEqual(['ben.cho@example.com', 'Ben', 'Cho', 'NetSec', 1, 2, true])
    expect(book.rows[5]).toEqual([])
    // Rich text runs together; a zero is a number, not a blank.
    expect(book.rows[6]).toEqual(['cy.park@example.com', 'Cy', 'Park', null, 0])
    expect(book.rows).toHaveLength(7)
  })

  it('reads inline strings (xlsxwriter in streaming mode)', async () => {
    const book = await readXlsx(fixture('inline.xlsx'))
    expect(book.rows).toEqual([
      ['Email', 'Name', 'Hub courses'],
      ['dee.fox@example.com', 'Dee Fox', 2],
    ])
  })

  it('reads openpyxl’s inline rich text and line breaks', async () => {
    const book = await readXlsx(fixture('openpyxl.xlsx'))
    expect(book.sheet).toBe('Trainings')
    expect(book.rows[0]).toEqual(['Email', 'First', 'Last', 'In-person trainings', 'Virtual trainings', 'Growth target'])
    expect(book.rows[1]).toEqual(['eve.ng@example.com', 'Eve', 'Ng', 3, null, 'Met'])
    expect(book.rows[2]).toEqual(['fay.ito@example.com', 'Fay', 'Ito', '2', 1, 'Not met'])
    expect(book.rows[3][0]).toBe('line\nbreak@example.com')
  })

  it('reads a workbook LibreOffice saved', async () => {
    const book = await readXlsx(fixture('libreoffice.xlsx'))
    expect(book.sheets).toEqual(['Fairs FY27', 'Notes'])
    expect(book.rows[2]).toEqual(['Email', 'First name', 'Last name', 'Team', 'Supplier fair 1', 'Supplier fair 2', 'Notes', 'Date'])
    expect(book.rows[3].slice(0, 7)).toEqual(['ana.lee@example.com', 'Ana', 'Lee', 'POSB', 'X', 'X', 'R&D <booth> "café"'])
    expect(book.rows[4].slice(0, 7)).toEqual(['ben.cho@example.com', 'Ben', 'Cho', 'NetSec', 1, 2, true])
  })

  it('picks a sheet by name, whatever its case', async () => {
    const book = await readXlsx(fixture('xlsxwriter.xlsx'), 'notes')
    expect(book.sheet).toBe('Notes')
    expect(book.rows).toEqual([['Second sheet']])
    await expect(readXlsx(fixture('xlsxwriter.xlsx'), 'Hub')).rejects.toThrow('There’s no sheet called “Hub”. The sheets are: Fairs FY27, Notes.')
  })

  it('refuses what isn’t an .xlsx, with a reason a person can act on', async () => {
    await expect(readXlsx(fixture('old.xls'))).rejects.toThrow(/old \.xls format.*save it as \.xlsx/)
    await expect(readXlsx(fixture('not-xlsx.xlsx'))).rejects.toThrow(XlsxError)
    await expect(readXlsx(new Uint8Array())).rejects.toThrow('This isn’t an .xlsx file')
  })
})

describe('decodeXml', () => {
  it('decodes entities and Excel’s _xHHHH_ escapes', () => {
    expect(decodeXml('R&amp;D &lt;b&gt; &quot;x&quot; &apos;y&apos; &#233; &#x41;')).toBe(`R&D <b> "x" 'y' é A`)
    expect(decodeXml('a_x000D_b')).toBe('a\rb')
    expect(decodeXml('&bogus;')).toBe('&bogus;')
  })
})
