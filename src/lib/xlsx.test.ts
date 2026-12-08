// The .xlsx reader, against workbooks made by three different writers
// (xlsxwriter, openpyxl and LibreOffice, see src/lib/fixtures/), so it isn't
// tuned to one, and some written by hand for what none of them produce,
// damaged and made-up files included. Fake reps only.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { type Cell, decodeXml, isUnreadable, readXlsx, UnreadableCell, XlsxError } from './xlsx'

const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))))

// Unreadable cells as plain objects, so a whole row can be compared at once.
const plain = (row: Cell[]) => row.map((c) => (isUnreadable(c) ? { error: c.error, formula: c.formula } : c))

// What reading one sheet gave, or the error, and how long it took.
async function timed(sheet: string) {
  const start = performance.now()
  try {
    const book = await readXlsx(fixture('hostile.xlsx'), sheet)
    return { book, error: null, ms: performance.now() - start }
  } catch (error) {
    return { book: null, error, ms: performance.now() - start }
  }
}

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

  it('tells a password-protected or encrypted-label file from an old .xls', async () => {
    // Both start the same way; only the protected one holds EncryptedPackage.
    await expect(readXlsx(fixture('protected.xlsx'))).rejects.toThrow(/protected: it has a password, or a sensitivity label/)
    await expect(readXlsx(fixture('old.xls'))).rejects.toThrow(/old \.xls format/)
  })

  it('reads a sheet saved as UTF-16, and a part whose name the workbook percent-encodes', async () => {
    expect((await readXlsx(fixture('utf16.xlsx'))).rows).toEqual([
      ['Email', 'Name'],
      ['nia.roe@example.com', 'Nia Roe'],
    ])
    expect((await readXlsx(fixture('encoded-name.xlsx'))).rows).toEqual([['Email'], ['nia.roe@example.com']])
  })

  it('moves on from an empty first sheet to the next one with something on it, unless asked for it', async () => {
    const book = await readXlsx(fixture('empty-first.xlsx'))
    expect(book.sheet).toBe('Data')
    expect(book.rows).toEqual([['Email'], ['nia.roe@example.com']])
    // Asked for by name, the empty one is what comes back.
    expect((await readXlsx(fixture('empty-first.xlsx'), 'Chart')).rows).toEqual([])
  })

  it('reads an empty <t/> as nothing, not as the text after it (by hand, with x: prefixes)', async () => {
    const book = await readXlsx(fixture('handmade.xlsx'))
    expect(book.sheet).toBe('Data')
    // "Name" and "Team" each come after an empty <x:t xml:space="preserve"/>
    // run, and an empty string item is "". The phonetic guide isn't read, a
    // comment between rows is skipped, and CDATA is taken as it is.
    expect(book.rows).toEqual([
      ['Email', 'Name', 'Supplier fairs', 'Team'],
      ['mo.ali@example.com', 'Mo & <Ali>', 2, '', ''],
    ])
  })

  it('starts at the first sheet Excel shows, and reads a hidden one when it’s named', async () => {
    const book = await readXlsx(fixture('hidden-first.xlsx'))
    // Lists is hidden and Old is very hidden (only a macro can show it).
    expect(book.sheets).toEqual(['Lists', 'Old', 'Fairs'])
    expect(book.sheet).toBe('Fairs')
    expect(book.rows).toEqual([['Email', 'Supplier fairs'], ['gil.ruiz@example.com', 1]])
    expect((await readXlsx(fixture('hidden-first.xlsx'), 'lists')).rows).toEqual([['POSB'], ['NetSec']])
    expect((await readXlsx(fixture('hidden-first.xlsx'), 'OLD')).rows).toEqual([['Email'], ['old.rep@example.com']])
  })

  it('passes over a chart sheet in front, which has no cells, unless it’s named (xlsxwriter)', async () => {
    // Chart is a chart sheet, then Lists is hidden, then Data.
    const book = await readXlsx(fixture('chart-first.xlsx'))
    expect(book.sheets).toEqual(['Chart', 'Lists', 'Data'])
    expect(book.sheet).toBe('Data')
    expect(book.rows).toEqual([['Email', 'Supplier fairs'], ['nia.roe@example.com', 3]])
    expect((await readXlsx(fixture('chart-first.xlsx'), 'Chart')).rows).toEqual([])
    // And 30,000 of them, each with its own relationship, take no time.
    const start = performance.now()
    expect((await readXlsx(fixture('many-sheets.xlsx'))).sheet).toBe('Data')
    expect(performance.now() - start).toBeLessThan(1000)
  })

  it('finds a sheet however its relationship points to it', async () => {
    // Relative to xl/: ../xl/worksheets/back.xml (the shared strings are
    // at ../xl/sharedStrings.xml too, see the test above), ../worksheets/
    // sheet1.xml, which is up out of xl/, and ./worksheets/./formulas.xml.
    // And /xl/worksheets/top.xml, from the top of the zip.
    expect((await readXlsx(fixture('handmade.xlsx'), 'Back in')).rows).toEqual([['Back in']])
    expect((await readXlsx(fixture('handmade.xlsx'), 'Up a level')).rows).toEqual([['Up a level']])
    expect((await readXlsx(fixture('handmade.xlsx'), 'From the top')).rows).toEqual([['From the top']])
    expect((await readXlsx(fixture('handmade.xlsx'), 'Formulas')).rows).toHaveLength(2)
  })

  it('finds a part whatever the case of its name, or with \\ from a Windows zip (by hand)', async () => {
    // Case points to worksheets/Sheet1.xml and SharedStrings.xml, which are
    // sheet1.xml and sharedStrings.xml in the zip. Backslash's part is
    // xl\worksheets\back.xml.
    expect((await readXlsx(fixture('odd-paths.xlsx'), 'Case')).rows).toEqual([['Case']])
    expect((await readXlsx(fixture('odd-paths.xlsx'), 'Backslash')).rows).toEqual([['Backslash']])
  })

  it('refuses a part that’s damaged, or a cell pointing past the shared strings, saying so (by hand)', async () => {
    for (const [sheet, why] of [
      ['Bad text', 'a cell in the sheet “Bad text” points to text that isn’t in the file'], // <v>9</v>, with two strings
      ['Won’t unpack', 'xl/worksheets/sheet2.xml won’t unpack'], // its compressed data is garbage
      ['Cut short', 'xl/worksheets/sheet3.xml is cut short'], // the zip says it's bigger than the whole file
      ['No header', 'xl/worksheets/sheet4.xml is missing its header'], // the zip points past the end of the file
    ]) {
      const error = await readXlsx(fixture('damaged.xlsx'), sheet).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(XlsxError)
      expect((error as Error).message).toBe(`This .xlsx is damaged (${why}).`)
    }
    // A shared string cell with an empty <v>, or none, is blank, not the
    // first string.
    expect((await readXlsx(fixture('damaged.xlsx'), 'Empty text')).rows).toEqual([['Email']])
  })

  it('gives an unreadable cell, not a blank, for an error or a formula with no result (openpyxl)', async () => {
    const book = await readXlsx(fixture('formulas.xlsx'))
    expect(book.rows.map(plain)).toEqual([
      ['Email', 'Name', 'Supplier fairs', 'Hub courses', 'Growth target'],
      ['hal.kim@example.com', 'Hal Kim', { error: null, formula: '1+1' }, 1, 'Met'],
      ['ivy.wu@example.com', 'Ivy Wu', 2, { error: '#N/A', formula: null }, 'Not met'],
      ['jon.oh@example.com', 'Jon Oh', 1, 0],
      [null, 'Total', { error: null, formula: 'SUM(C2:C4)' }, { error: null, formula: 'SUM(D2:D4)' }],
    ])
    const noResult = book.rows[1][2] as UnreadableCell
    expect(noResult).toBeInstanceOf(UnreadableCell)
    expect(String(noResult)).toBe('=1+1')
    expect(noResult.reason).toBe('the cell is a formula with no saved result (open the file in Excel, save it, and import it again)')
    const error = book.rows[2][3] as UnreadableCell
    expect(String(error)).toBe('#N/A')
    expect(error.reason).toBe('the cell shows #N/A')
  })

  it('gives an unreadable cell for a formula whose saved result is an error (xlsxwriter, LibreOffice)', async () => {
    for (const name of ['errors.xlsx', 'errors-libreoffice.xlsx']) {
      expect((await readXlsx(fixture(name))).rows.map(plain)).toEqual([
        ['Email', 'Supplier fairs', 'Hub courses', 'Growth target'],
        ['kay.diaz@example.com', { error: '#N/A', formula: 'NA()' }, { error: '#DIV/0!', formula: '1/0' }, 'Met'],
        // A formula with its result saved is just the result.
        ['lee.ma@example.com', 3, true, 'Not met'],
      ])
    }
  })

  it('reads each kind of formula cell by what was saved with it (by hand)', async () => {
    const book = await readXlsx(fixture('handmade.xlsx'), 'Formulas')
    expect(book.rows.map(plain)).toEqual([
      [
        { error: null, formula: '1+1' }, // an empty <v>, the way openpyxl writes it
        { error: null, formula: 'A1*2' }, // no <v> at all
        '', // a text result that really is empty
        { error: '#REF!', formula: null }, // an error with no formula
        { error: null, formula: 'A1>1' }, // TRUE or FALSE, with no result
        null, // marked as an error, but with nothing in it
        4,
      ],
      // A copy of a shared formula carries no formula text of its own.
      [null, { error: null, formula: '' }, { error: null, formula: 'B2' }],
    ])
  })

  it('makes an unreadable cell text, never a blank, to code that doesn’t look for one', async () => {
    const cell: Cell = (await readXlsx(fixture('errors.xlsx'))).rows[1][1]
    expect(isUnreadable(cell)).toBe(true)
    expect(isUnreadable('#N/A')).toBe(false)
    expect(isUnreadable(null)).toBe(false)
    expect(cell).not.toBeNull()
    expect(String(cell).trim()).toBe('#N/A')
    expect(JSON.stringify([cell])).toBe('["#N/A"]')
  })

  it('refuses a row or column past Excel’s last, at once', async () => {
    for (const [sheet, message] of [
      ['Huge row', 'This .xlsx is damaged (the sheet “Huge row” has a row 200,000,000, and Excel stops at row 1,048,576).'],
      ['Row 1048577', 'This .xlsx is damaged (the sheet “Row 1048577” has a row 1,048,577, and Excel stops at row 1,048,576).'],
      ['Past XFD', 'This .xlsx is damaged (the sheet “Past XFD” has a cell past column XFD, where Excel stops).'],
    ]) {
      const { error, ms } = await timed(sheet)
      expect(error).toBeInstanceOf(XlsxError)
      expect((error as Error).message).toBe(message)
      expect(ms).toBeLessThan(1000)
    }
  })

  it('reads as far as Excel goes, without making rows for cells that are empty', async () => {
    // A styled but empty cell at XFD1048576 stretches nothing, and nor do
    // 400 rows that each have one at XFD (that would be 6.5 million cells).
    expect((await timed('Empty corner')).book?.rows).toEqual([['Email']])
    expect((await timed('Styled to XFD')).book?.rows).toEqual(Array.from({ length: 400 }, (_, i) => [i + 1]))
    // A value there keeps its place: row 1,048,576, column XFD.
    const corner = (await timed('Corner')).book!.rows
    expect(corner).toHaveLength(1_048_576)
    expect(corner[0]).toEqual(['Email'])
    expect(corner[1]).toEqual([])
    expect(corner.at(-1)).toHaveLength(16_384)
    expect(corner.at(-1)!.at(-1)).toBe(1)
    // 400 rows that each reach out to XFD would be 6.5 million cells.
    const { error, ms } = await timed('Spread out')
    expect((error as Error).message).toBe(
      'The sheet “Spread out” is too big to read here: counting each row from column A to its last cell, it’s more than 5,000,000 cells. Copy the rows you need into a new sheet and import that.',
    )
    expect(ms).toBeLessThan(1000)
  })

  it('refuses a tag that never ends, or tags that never close, at once however long', async () => {
    for (const [sheet, why] of [
      ['Long tag', 'xl/worksheets/sheet7.xml isn’t well-formed XML'], // <c aaa…/>, 400,000 characters and no =
      ['Unclosed quote', 'xl/worksheets/sheet8.xml isn’t well-formed XML'], // r=" and 400,000 characters
      ['Unclosed rows', 'xl/worksheets/sheet10.xml has a row inside a row'], // 200,000 <row>s
      ['Unclosed cells', 'xl/worksheets/sheet11.xml has a cell inside a cell'], // 200,000 <c>s in one row
      ['Deep', 'xl/worksheets/sheet12.xml has elements nested more than 100 deep'], // 200,000, each inside the last
    ]) {
      const { error, ms } = await timed(sheet)
      expect(error).toBeInstanceOf(XlsxError)
      expect((error as Error).message).toBe(`This .xlsx is damaged (${why}).`)
      expect(ms).toBeLessThan(1000)
    }
    // A long tag that's well formed is fine: a cell with 10,000 attributes.
    const { book, ms } = await timed('Many attributes')
    expect(book?.rows).toEqual([[7]])
    expect(ms).toBeLessThan(1000)
  })
})

describe('decodeXml', () => {
  it('decodes entities and Excel’s _xHHHH_ escapes', () => {
    expect(decodeXml('R&amp;D &lt;b&gt; &quot;x&quot; &apos;y&apos; &#233; &#x41;')).toBe(`R&D <b> "x" 'y' é A`)
    expect(decodeXml('a_x000D_b')).toBe('a\rb')
    expect(decodeXml('&bogus;')).toBe('&bogus;')
  })
})
