// Reads a worksheet out of an Excel .xlsx file, with no library: an .xlsx
// is a zip of XML files, and the importer only needs what's in the cells.
// That keeps a third-party package out of the one tool that handles real
// reps' names and emails. It uses DecompressionStream, which Node 18+ and
// every current browser have, so the same code runs in the import script
// and in the tests.
//
// What it understands: the first sheet (or one named), cells holding text
// (shared, inline or from a formula), numbers, TRUE/FALSE and errors (read
// as blank). What it doesn't need, it skips: styles, formats, merged cells
// and the like, so a date comes through as Excel's day number. The old .xls
// format is a different thing entirely, and is refused with a note to save
// it as .xlsx.

export type Cell = string | number | boolean | null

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
async function readPart(bytes: Uint8Array, entries: Map<string, Entry>, name: string): Promise<string | null> {
  const entry = entries.get(name)
  if (!entry) return null
  if (entry.size > MAX_PART_BYTES) throw new XlsxError('This .xlsx unpacks to more than 50 MB, so it isn’t read.')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(entry.offset, true) !== 0x04034b50) throw new XlsxError(`This .xlsx is damaged (${name} is missing its header).`)
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true)
  const data = bytes.subarray(start, start + entry.compressedSize)
  if (entry.method === 0) return text.decode(data)
  if (entry.method === 8) return text.decode(await inflate(data))
  throw new XlsxError(`This .xlsx uses a compression it can’t read (method ${entry.method}).`)
}

// XML text: the five named entities and numbered ones, then Excel's own
// _xHHHH_ escapes for characters XML can't hold (like a line break).
export function decodeXml(value: string): string {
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

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) out[m[1]] = decodeXml(m[3] ?? m[4] ?? '')
  return out
}

// Every <t> inside a string item, run together, leaving out the phonetic
// guide text (<rPh>) some East Asian editions add.
function runText(inner: string): string {
  let out = ''
  for (const m of inner.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g)) {
    out += decodeXml(m[1] ?? '')
  }
  return out
}

function sharedStrings(xml: string | null): string[] {
  if (!xml) return []
  return [...xml.matchAll(/<(?:\w+:)?si(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map((m) => runText(m[1] ?? ''))
}

// "C12" to its column, from 0: A is 0, Z is 25, AA is 26.
function columnOf(ref: string | undefined): number | null {
  const letters = ref?.match(/^([A-Z]+)\d*$/i)?.[1]
  if (!letters) return null
  let n = 0
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

function sheetRows(xml: string, strings: string[]): Cell[][] {
  const rows: Cell[][] = []
  let nextRow = 0
  for (const row of xml.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const r = Number(attributes(row[1]).r)
    const index = Number.isInteger(r) && r > 0 ? r - 1 : nextRow
    nextRow = index + 1
    const cells: Cell[] = []
    let nextColumn = 0
    for (const cell of (row[2] ?? '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const a = attributes(cell[1])
      const column = columnOf(a.r) ?? nextColumn
      nextColumn = column + 1
      const inner = cell[2] ?? ''
      const v = inner.match(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1]
      let value: Cell = null
      if (a.t === 's') value = v === undefined ? null : (strings[Number(v)] ?? null)
      else if (a.t === 'inlineStr') value = runText(inner.match(/<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/)?.[1] ?? '')
      else if (a.t === 'str') value = v === undefined ? null : decodeXml(v)
      else if (a.t === 'b') value = v === undefined ? null : v.trim() === '1'
      else if (a.t === 'e') value = null
      else if (v !== undefined && v.trim() !== '') {
        const n = Number(v)
        value = Number.isFinite(n) ? n : decodeXml(v)
      }
      cells[column] = value
    }
    rows[index] = Array.from(cells, (c) => c ?? null)
  }
  const grid = Array.from(rows, (r) => r ?? [])
  while (grid.length && grid.at(-1)!.every((c) => c === null || c === '')) grid.pop()
  return grid
}

export interface Workbook {
  sheet: string // the sheet that was read
  sheets: string[] // every sheet, in order
  rows: Cell[][]
}

// The sheet named, or the first one, as rows of cells. A cell that's empty
// is null; rows keep their place, so row 3 in Excel is rows[2] here.
export async function readXlsx(input: Uint8Array, sheetName?: string): Promise<Workbook> {
  if (input.length >= 4 && input[0] === 0xd0 && input[1] === 0xcf && input[2] === 0x11 && input[3] === 0xe0) {
    throw new XlsxError('This is the old .xls format. Open it in Excel and save it as .xlsx (or .csv).')
  }
  const entries = zipEntries(input)
  const workbook = await readPart(input, entries, 'xl/workbook.xml')
  if (!workbook) throw new XlsxError('This zip isn’t an Excel workbook (no xl/workbook.xml).')
  const sheets = [...workbook.matchAll(/<(?:\w+:)?sheet\b([^>]*?)\/?>/g)].map((m) => attributes(m[1]))
  if (!sheets.length) throw new XlsxError('This workbook has no sheets.')
  const wanted = sheetName ? sheets.find((s) => s.name?.toLowerCase() === sheetName.toLowerCase()) : sheets[0]
  if (!wanted) throw new XlsxError(`There’s no sheet called “${sheetName}”. The sheets are: ${sheets.map((s) => s.name).join(', ')}.`)

  // The sheet's file, through the workbook's relationships.
  const rels = (await readPart(input, entries, 'xl/_rels/workbook.xml.rels')) ?? ''
  const relId = wanted['r:id'] ?? Object.entries(wanted).find(([k]) => k.endsWith(':id'))?.[1]
  const rel = [...rels.matchAll(/<(?:\w+:)?Relationship\b([^>]*?)\/?>/g)].map((m) => attributes(m[1])).find((r) => r.Id === relId)
  let target = rel?.Target ?? `worksheets/sheet${sheets.indexOf(wanted) + 1}.xml`
  target = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`
  const sheetXml = await readPart(input, entries, target)
  if (!sheetXml) throw new XlsxError(`This workbook is missing the sheet “${wanted.name}” (${target}).`)

  const strings = sharedStrings(await readPart(input, entries, 'xl/sharedStrings.xml'))
  return { sheet: wanted.name ?? 'Sheet1', sheets: sheets.map((s) => s.name ?? ''), rows: sheetRows(sheetXml, strings) }
}
