// Reads a worksheet out of an Excel .xlsx file, with no library: an .xlsx
// is a zip of XML files, and the importer only needs what's in the cells.
// That keeps a third-party package out of the one tool that handles real
// reps' names and emails. It uses DecompressionStream, which Node 18+ and
// every current browser have, so the same code runs in the import script
// and in the tests.
//
// What it understands: the first visible sheet of cells, not a chart (or
// one named, hidden or not), cells holding text (shared, inline or from a
// formula), numbers and TRUE/FALSE. A cell it can't give a value for, an
// error like #N/A or a formula saved without its result, comes back as an
// UnreadableCell rather than a blank (see below). What it doesn't need, it
// skips: styles, formats, merged cells and the like, so a date comes
// through as Excel's day number. The old .xls format is a different thing
// entirely, and is refused with a note to save it as .xlsx; so is a file
// with a password or an encrypting sensitivity label, with a note to save
// an unprotected copy.
//
// Each XML part is read in one pass from start to end, and a row or column
// past Excel's own limits is refused as soon as it's seen, so a damaged or
// made-up file fails quickly instead of tying the import up.

// A cell's value: text, a number, TRUE/FALSE, or null when it's empty. An
// UnreadableCell is a cell that isn't empty but has no value to give (an
// error, or a formula with no saved result); check with isUnreadable before
// reading a cell as text, because it's a String too.
export type Cell = string | number | boolean | null | UnreadableCell

// A cell that isn't empty but has nothing the reader can use: an error,
// like #N/A or #DIV/0! (from a formula, or typed in), or a formula saved
// without its result, the way openpyxl writes them. Excel works a formula
// out when it opens the file, but nothing here can, and reading either as
// blank would quietly turn a count into 0. So the caller gets one of these
// and decides; the importer leaves the row out, giving the reason.
//
// It's a String as well ("#N/A", or the formula, like "=SUM(B2:B9)"), so
// code that only expects text still sees something there, not a blank,
// and nothing mistakes it for a number.
export class UnreadableCell extends String {
  readonly error: string | null // the error the cell shows, like "#N/A"; null for a formula with no result
  readonly formula: string | null // the formula, without its "=", when the cell has one
  readonly reason: string // what's wrong, for a person: "the cell shows #N/A"

  constructor(error: string | null, formula: string | null) {
    super(error ?? `=${formula ?? ''}`)
    this.error = error
    this.formula = formula
    this.reason = error
      ? `the cell shows ${error}`
      : 'the cell is a formula with no saved result (open the file in Excel, save it, and import it again)'
  }
}

export function isUnreadable(value: unknown): value is UnreadableCell {
  return value instanceof UnreadableCell
}

export class XlsxError extends Error {}

interface Entry {
  method: number
  compressedSize: number
  size: number
  offset: number
}

// Nothing a contributor sends comes anywhere near this. A file whose parts
// would unpack bigger is refused rather than read into memory.
const MAX_PART_BYTES = 50 * 1024 * 1024

// Excel's own limits: no sheet has a row past 1,048,576 or a column past
// XFD (16,384), so a file that says it does is damaged or made up.
const MAX_ROWS = 1_048_576
const MAX_COLUMNS = 16_384

// Rows come back whole, gaps and all, so a few cells strewn far apart could
// otherwise take gigabytes. Counting each row from column A to its last
// cell, no contributor's sheet comes anywhere near this.
const MAX_GRID_CELLS = 5_000_000

// Real parts nest a dozen elements deep at most. Deeper means something's
// wrong, like a run of tags that never close.
const MAX_DEPTH = 100

const text = new TextDecoder('utf-8')

// The zip's table of contents: the central directory, found from the
// end-of-directory record at the back of the file.
function zipEntries(bytes: Uint8Array): Map<string, Entry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw new XlsxError('This isn’t an .xlsx file (no zip directory found).')
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  if (at === 0xffffffff || count === 0xffff) throw new XlsxError('This .xlsx is too big to read here (it uses ZIP64).')
  const entries = new Map<string, Entry>()
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new XlsxError('This .xlsx is damaged (its zip directory is broken).')
    const nameLength = view.getUint16(at + 28, true)
    const extraLength = view.getUint16(at + 30, true)
    const commentLength = view.getUint16(at + 32, true)
    const name = text.decode(bytes.subarray(at + 46, at + 46 + nameLength))
    entries.set(name, {
      method: view.getUint16(at + 10, true),
      compressedSize: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      offset: view.getUint32(at + 42, true),
    })
    at += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > MAX_PART_BYTES) {
      await reader.cancel()
      throw new XlsxError('This .xlsx unpacks to more than 50 MB, so it isn’t read.')
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

// One part of the zip, as text. Each part's local header can carry a
// different-sized extra field from the directory's, so it's read from there.
// Part names don't care about case (Excel opens a file whose relationship
// says Sheet1.xml for sheet1.xml), and a zip made on Windows can have \ in
// them, so either is tried when the exact name isn't there.
// A part's text. Almost every writer uses UTF-8; one that saved a part as
// UTF-16 says so with a byte-order mark.
function decodeText(data: Uint8Array): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data)
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data)
  return text.decode(data)
}

async function readPart(bytes: Uint8Array, entries: Map<string, Entry>, name: string): Promise<string | null> {
  const loose = (n: string) => n.replace(/\\/g, '/').toLowerCase()
  const entry = entries.get(name) ?? [...entries].find(([n]) => loose(n) === loose(name))?.[1]
  if (!entry) return null
  if (entry.size > MAX_PART_BYTES) throw new XlsxError('This .xlsx unpacks to more than 50 MB, so it isn’t read.')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (entry.offset + 30 > bytes.length || view.getUint32(entry.offset, true) !== 0x04034b50) throw new XlsxError(`This .xlsx is damaged (${name} is missing its header).`)
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true)
  if (start + entry.compressedSize > bytes.length) throw new XlsxError(`This .xlsx is damaged (${name} is cut short).`)
  const data = bytes.subarray(start, start + entry.compressedSize)
  if (entry.method === 0) return decodeText(data)
  if (entry.method !== 8) throw new XlsxError(`This .xlsx uses a compression it can’t read (method ${entry.method}).`)
  try {
    return decodeText(await inflate(data))
  } catch (error) {
    // Data that won't unpack fails with a bare TypeError, often with no
    // message at all.
    if (error instanceof XlsxError) throw error
    throw new XlsxError(`This .xlsx is damaged (${name} won’t unpack).`)
  }
}

// XML text: the five named entities and numbered ones, then Excel's own
// _xHHHH_ escapes for characters XML can't hold (like a line break).
export function decodeXml(value: string): string {
  if (!value.includes('&') && !value.includes('_')) return value // most values, and quicker to check
  return value
    .replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (whole, code: string) => {
      const lower = code.toLowerCase()
      if (lower === 'lt') return '<'
      if (lower === 'gt') return '>'
      if (lower === 'amp') return '&'
      if (lower === 'quot') return '"'
      if (lower === 'apos') return "'"
      const n = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10)
      return Number.isFinite(n) && n <= 0x10ffff ? String.fromCodePoint(n) : whole
    })
    .replace(/_x([0-9a-f]{4})_/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
}

interface XmlVisitor {
  open(name: string, attributes: Record<string, string>): void
  close(name: string): void
  text?(raw: string): void // still escaped: decodeXml it once it's all in
}

// An element's name, and one attribute with the space before it. The y
// flag holds each to the spot the scan has reached, so none can run ahead
// and try the rest of the part from every position, which is what made
// long or unclosed tags take minutes.
const NAME = /[^\s/>]+/y
const ATTRIBUTE = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y
const SPACE = /\s*/y

// Goes through an XML part once, start to end, telling the visitor about
// each element as it opens and closes (one written <x/> does both) and each
// run of text between. Names come without their prefix, so <x:row> is
// "row". Anything that isn't well-formed, like a tag that never closes or a
// close that doesn't match, is refused as damaged.
function walkXml(xml: string, part: string, visit: XmlVisitor): void {
  const damaged = () => new XlsxError(`This .xlsx is damaged (${part} isn’t well-formed XML).`)
  const past = (marker: string, from: number) => {
    const found = xml.indexOf(marker, from)
    if (found < 0) throw damaged()
    return found + marker.length
  }
  const open: string[] = []
  let at = 0
  while (at < xml.length) {
    const lt = xml.indexOf('<', at)
    if (lt !== at) visit.text?.(xml.slice(at, lt < 0 ? xml.length : lt))
    if (lt < 0) break
    const next = xml[lt + 1]
    if (next === '!' && xml.startsWith('<!--', lt)) at = past('-->', lt + 4)
    else if (next === '!' && xml.startsWith('<![CDATA[', lt)) {
      // Taken as it is, so it's escaped here for decodeXml to undo later.
      at = past(']]>', lt + 9)
      visit.text?.(xml.slice(lt + 9, at - 3).replace(/&/g, '&amp;').replace(/</g, '&lt;'))
    } else if (next === '?') at = past('?>', lt + 2)
    else if (next === '!') at = past('>', lt + 2)
    else if (next === '/') {
      at = past('>', lt + 2)
      const name = xml.slice(lt + 2, at - 1).trimEnd()
      if (open.pop() !== name) throw damaged()
      visit.close(name.slice(name.indexOf(':') + 1))
    } else {
      NAME.lastIndex = lt + 1
      const name = NAME.exec(xml)?.[0]
      if (!name) throw damaged()
      const attributes: Record<string, string> = {}
      let p = NAME.lastIndex
      for (;;) {
        ATTRIBUTE.lastIndex = p
        const m = ATTRIBUTE.exec(xml)
        if (!m) break
        attributes[m[1]] = decodeXml(m[2] ?? m[3])
        p = ATTRIBUTE.lastIndex
      }
      SPACE.lastIndex = p
      SPACE.exec(xml)
      p = SPACE.lastIndex
      const local = name.slice(name.indexOf(':') + 1)
      if (xml[p] === '>') {
        if (open.push(name) > MAX_DEPTH) throw new XlsxError(`This .xlsx is damaged (${part} has elements nested more than ${MAX_DEPTH} deep).`)
        visit.open(local, attributes)
        at = p + 1
      } else if (xml.startsWith('/>', p)) {
        visit.open(local, attributes)
        visit.close(local)
        at = p + 2
      } else throw damaged()
    }
  }
  if (open.length) throw damaged()
}

// The attributes of every element with this name, in order.
function elements(xml: string, part: string, name: string): Record<string, string>[] {
  const found: Record<string, string>[] = []
  walkXml(xml, part, {
    open: (n, attributes) => {
      if (n === name) found.push(attributes)
    },
    close: () => {},
  })
  return found
}

// Every string item: its <t>s run together, leaving out the phonetic guide
// text (<rPh>) some East Asian editions add.
function sharedStrings(xml: string | null, part: string): string[] {
  if (!xml) return []
  const out: string[] = []
  let item: string | null = null
  let inText = false
  let phonetic = 0
  walkXml(xml, part, {
    open(name) {
      if (name === 'si') item = ''
      else if (name === 'rPh') phonetic++
      else if (name === 't') inText = true
    },
    close(name) {
      if (name === 'si') {
        out.push(decodeXml(item ?? ''))
        item = null
      } else if (name === 'rPh') phonetic--
      else if (name === 't') inText = false
    },
    text(raw) {
      if (item !== null && inText && !phonetic) item += raw
    },
  })
  return out
}

// "C12" to its column, from 0: A is 0, Z is 25, AA is 26. Anything past
// three letters is past XFD, so it comes back as MAX_COLUMNS to be refused.
function columnOf(ref: string | undefined): number | null {
  const letters = ref?.match(/^([A-Z]+)\d*$/i)?.[1]
  if (!letters) return null
  if (letters.length > 3) return MAX_COLUMNS
  let n = 0
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

interface OpenCell {
  type: string | undefined // the t attribute: s, inlineStr, str, b, e, or none for a number
  column: number
  value: string | null // what's in <v>, still escaped
  formula: string | null // what's in <f>, still escaped
  inline: string | null // the text of an inline string (<is>), still escaped
}

function cellValue(cell: OpenCell, strings: string[], sheet: string): Cell {
  const { type, value: v, formula: f } = cell
  // A formula with no result saved: openpyxl writes <f> and an empty <v>.
  // Only a text result can really be empty.
  if (f !== null && type !== 'inlineStr' && (v === null || (v.trim() === '' && type !== 'str'))) return new UnreadableCell(null, decodeXml(f))
  if (type === 's') {
    if (v === null || v.trim() === '') return null
    // A number past the end of the shared strings means the file is
    // damaged. Reading it as blank would turn a count into 0.
    const found = strings[Number(v)]
    if (found === undefined) throw new XlsxError(`This .xlsx is damaged (a cell in the sheet “${sheet}” points to text that isn’t in the file).`)
    return found
  }
  if (type === 'inlineStr') return decodeXml(cell.inline ?? '')
  if (type === 'str') return v === null ? null : decodeXml(v)
  if (type === 'b') return v === null ? null : v.trim() === '1'
  if (type === 'e') return v === null || v.trim() === '' ? null : new UnreadableCell(decodeXml(v).trim(), f === null ? null : decodeXml(f))
  if (v === null || v.trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : decodeXml(v)
}

function sheetRows(xml: string, part: string, sheet: string, strings: string[]): Cell[][] {
  const damaged = (why: string) => new XlsxError(`This .xlsx is damaged (${why}).`)
  const tooBig = () =>
    new XlsxError(`The sheet “${sheet}” is too big to read here: counting each row from column A to its last cell, it’s more than ${MAX_GRID_CELLS.toLocaleString('en-US')} cells. Copy the rows you need into a new sheet and import that.`)
  // While reading, a row only has the cells that hold something, and only
  // the rows that are there are kept, so gaps cost nothing yet.
  const rows: { index: number; cells: Cell[] }[] = []
  let row: Cell[] | null = null
  let rowIndex = 0
  let nextRow = 0
  let nextColumn = 0
  let last = -1 // the last row with something in it
  let spread = 0 // the rows' lengths so far, to stop early on a sheet that's too big
  let cell: OpenCell | null = null
  let into: 'value' | 'formula' | null = null
  let inInline = false
  let inText = false
  let phonetic = 0

  walkXml(xml, part, {
    open(name, a) {
      if (name === 'row') {
        if (row) throw damaged(`${part} has a row inside a row`)
        const r = Number(a.r)
        rowIndex = Number.isInteger(r) && r > 0 ? r - 1 : nextRow
        if (rowIndex >= MAX_ROWS) throw damaged(`the sheet “${sheet}” has a row ${(rowIndex + 1).toLocaleString('en-US')}, and Excel stops at row ${MAX_ROWS.toLocaleString('en-US')}`)
        nextRow = rowIndex + 1
        nextColumn = 0
        row = []
        rows.push({ index: rowIndex, cells: row })
      } else if (!row) return
      else if (name === 'c') {
        if (cell) throw damaged(`${part} has a cell inside a cell`)
        const column = columnOf(a.r) ?? nextColumn
        if (column >= MAX_COLUMNS) throw damaged(`the sheet “${sheet}” has a cell past column XFD, where Excel stops`)
        nextColumn = column + 1
        cell = { type: a.t, column, value: null, formula: null, inline: null }
      } else if (!cell) return
      else if (name === 'v') {
        into = 'value'
        cell.value ??= ''
      } else if (name === 'f') {
        into = 'formula'
        cell.formula ??= ''
      } else if (name === 'is') {
        inInline = true
        cell.inline ??= ''
      } else if (name === 'rPh') phonetic++
      else if (name === 't' && inInline) inText = true
    },
    close(name) {
      if (name === 'row' && row) {
        spread += Math.max(row.length, 1)
        if (spread > MAX_GRID_CELLS) throw tooBig()
        row = null
      } else if (name === 'c' && row && cell) {
        const value = cellValue(cell, strings, sheet)
        // Empty cells aren't stored, so one far out (a styled but empty
        // XFD1048576, say) doesn't stretch the row.
        if (value !== null || cell.column < row.length) row[cell.column] = value
        if (value !== null && value !== '') last = Math.max(last, rowIndex)
        cell = null
      } else if (!cell) return // as in open, nothing outside a cell counts
      else if (name === 'v' || name === 'f') into = null
      else if (name === 'is') inInline = false
      else if (name === 'rPh') phonetic--
      else if (name === 't') inText = false
    },
    text(raw) {
      if (!cell) return
      if (into === 'value') cell.value += raw
      else if (into === 'formula') cell.formula += raw
      else if (inInline && inText && !phonetic) cell.inline += raw
    },
  })

  // Now the rows in full: every row up to the last with something in it,
  // each as far as its last cell, with null for each empty cell between.
  // Rows come in order in every file seen, but needn't; if a row number
  // comes twice, the later one counts, as it did before.
  const kept: { index: number; cells: Cell[] }[] = []
  for (const r of rows.sort((a, b) => a.index - b.index)) {
    if (r.index > last) break
    if (kept.at(-1)?.index === r.index) kept.pop()
    kept.push(r)
  }
  let size = last + 1
  for (const r of kept) size += Math.max(r.cells.length - 1, 0)
  if (size > MAX_GRID_CELLS) throw tooBig()
  const grid: Cell[][] = []
  for (const { index, cells } of kept) {
    while (grid.length < index) grid.push([])
    let width = cells.length
    while (width > 0 && (cells[width - 1] ?? null) === null) width--
    grid.push(Array.from({ length: width }, (_, k) => cells[k] ?? null))
  }
  while (grid.length && grid.at(-1)!.every((c) => c === null || c === '')) grid.pop()
  return grid
}

// Where a relationship points, as a name in the zip. A target is relative
// to the folder of the part it belongs to (xl/ for the workbook), with ./
// and ../ as in a web address, unless it starts with /, the top of the zip.
function resolveTarget(folder: string, target: string): string {
  const path = target.startsWith('/') ? [] : folder.split('/').filter(Boolean)
  for (const step of target.split('/')) {
    if (step === '..') path.pop()
    else if (step && step !== '.') path.push(step)
  }
  return path.join('/')
}

export interface Workbook {
  sheet: string // the sheet that was read
  sheets: string[] // every sheet, in order, hidden ones too
  rows: Cell[][]
}

const utf16le = (word: string) => Uint8Array.from([...word].flatMap((c) => [c.charCodeAt(0), 0]))

// Whether the bytes hold the pattern anywhere.
function contains(bytes: Uint8Array, pattern: Uint8Array): boolean {
  outer: for (let i = bytes.indexOf(pattern[0]); i !== -1 && i <= bytes.length - pattern.length; i = bytes.indexOf(pattern[0], i + 1)) {
    for (let j = 1; j < pattern.length; j++) if (bytes[i + j] !== pattern[j]) continue outer
    return true
  }
  return false
}

// The sheet named, or the first sheet of cells Excel shows, as rows. A cell
// that's empty is null; rows keep their place, so row 3 in Excel is rows[2]
// here. Each row stops at its last cell, and the rows at the last one with
// something in it.
export async function readXlsx(input: Uint8Array, sheetName?: string): Promise<Workbook> {
  // An old .xls and an encrypted .xlsx both start like this: Office wraps a
  // workbook with a password, or a sensitivity label that encrypts it, in
  // the same container, with a stream called EncryptedPackage inside.
  if (input.length >= 4 && input[0] === 0xd0 && input[1] === 0xcf && input[2] === 0x11 && input[3] === 0xe0) {
    if (contains(input, utf16le('EncryptedPackage'))) {
      throw new XlsxError(
        'This file is protected: it has a password, or a sensitivity label that encrypts it. Save a copy without the password (or with a label that doesn’t encrypt) and import that.',
      )
    }
    throw new XlsxError('This is the old .xls format. Open it in Excel and save it as .xlsx (or .csv).')
  }
  const entries = zipEntries(input)
  const workbook = await readPart(input, entries, 'xl/workbook.xml')
  if (!workbook) throw new XlsxError('This zip isn’t an Excel workbook (no xl/workbook.xml).')
  const sheets = elements(workbook, 'xl/workbook.xml', 'sheet')
  if (!sheets.length) throw new XlsxError('This workbook has no sheets.')

  // Each sheet's file, and the shared strings', through the workbook's
  // relationships.
  const relsPart = 'xl/_rels/workbook.xml.rels'
  const rels = await readPart(input, entries, relsPart)
  const relationships = rels ? elements(rels, relsPart, 'Relationship') : []
  // Looked up by Id, not searched for each sheet, so a workbook with
  // thousands of sheets doesn't take minutes.
  const byId = new Map<string | undefined, Record<string, string>>()
  for (const r of relationships) if (!byId.has(r.Id)) byId.set(r.Id, r)
  const relationship = (s: Record<string, string>) => byId.get(s['r:id'] ?? Object.entries(s).find(([k]) => k.endsWith(':id'))?.[1])

  // Asked for by name, any sheet will do. Otherwise it's the first sheet of
  // cells a person sees in Excel: a hidden sheet at the front is usually a
  // list the others look things up in, not the data, and a chart sheet in
  // front has no cells at all.
  const shown = (s: Record<string, string>) => s.state !== 'hidden' && s.state !== 'veryHidden'
  const ofCells = (s: Record<string, string>) => relationship(s)?.Type?.endsWith('/worksheet') ?? true
  const wanted = sheetName
    ? sheets.find((s) => s.name?.toLowerCase() === sheetName.toLowerCase())
    : (sheets.find((s) => shown(s) && ofCells(s)) ?? sheets.find(shown) ?? sheets[0])
  if (!wanted) throw new XlsxError(`There’s no sheet called “${sheetName}”. The sheets are: ${sheets.map((s) => s.name).join(', ')}.`)

  // A part's name as the relationship gives it, or, if the zip has it
  // under its plain name, with any %20 and the like decoded.
  const readTarget = async (target: string) => {
    const found = await readPart(input, entries, target)
    if (found !== null) return found
    let plain: string
    try {
      plain = decodeURIComponent(target)
    } catch {
      return null
    }
    return plain === target ? null : readPart(input, entries, plain)
  }
  const stringsTarget = relationships.find((r) => r.Type?.endsWith('/sharedStrings'))?.Target ?? 'sharedStrings.xml'
  const stringsPart = resolveTarget('xl', stringsTarget)
  const strings = sharedStrings(await readTarget(stringsPart), stringsPart)

  const read = async (s: Record<string, string>) => {
    const target = resolveTarget('xl', relationship(s)?.Target ?? `worksheets/sheet${sheets.indexOf(s) + 1}.xml`)
    const sheetXml = await readTarget(target)
    if (!sheetXml) throw new XlsxError(`This workbook is missing the sheet “${s.name}” (${target}).`)
    const name = s.name ?? 'Sheet1'
    return { sheet: name, sheets: sheets.map((x) => x.name ?? ''), rows: sheetRows(sheetXml, target, name, strings) }
  }
  const book = await read(wanted)
  // Not asked for by name, and the first sheet a person sees is empty (a
  // chart that LibreOffice saved as an ordinary sheet, say): the next shown
  // sheet with something on it is the data.
  if (!sheetName && !book.rows.length) {
    for (const s of sheets.slice(sheets.indexOf(wanted) + 1).filter((x) => shown(x) && ofCells(x))) {
      const next = await read(s)
      if (next.rows.length) return next
    }
  }
  return book
}
