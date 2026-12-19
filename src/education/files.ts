import { parse } from 'csv-parse/sync'
import { fromBufferPromise } from 'yauzl'
import { ZipFile } from 'yazl'
import { SaxesParser } from 'saxes'
import { buffer } from 'node:stream/consumers'
import { Problem } from '../core/config.ts'
import type { Lesson } from './plans.ts'

type Table = string[][]
function check(ok: unknown): asserts ok {
  if (!ok) throw new Problem(400, 'Проверьте документ, размер, состав архива и отсутствие формул')
}
function column(ref: string) {
  const key = /^([A-Z]{1,2})\d+$/.exec(ref)?.[1]
  check(key)
  const i = [...key].reduce((n, s) => n * 26 + s.charCodeAt(0) - 64, 0)
  check(i <= 64)
  return i - 1
}
// Извлекаем только текст таблиц. Ссылки и встроенные объекты не открываются.
function xml(
  data: string,
  kind: 'word' | 'sheet' | 'shared',
  shared: string[],
  budget = { chars: 3000000 },
) {
  const tables: Table[] = [],
    parser = new SaxesParser()
  let depth = 0,
    table: Table = [],
    row: string[] = [],
    value = '',
    capture = false,
    type = '',
    index = 0,
    inside = false
  if (kind === 'sheet') tables.push(table)
  const local = (s: string) => s.split(':').at(-1)!
  parser.on('doctype', () => check(false))
  parser.on('opentag', (tag) => {
    check(++depth <= 64)
    const n = local(tag.name)
    check(!['f', 'fldSimple', 'instrText', 'altChunk'].includes(n))
    if (kind === 'word') {
      if (n === 'tbl') {
        check(tables.length < 30)
        check(!inside)
        inside = true
        table = []
        tables.push(table)
      }
      if (!inside) return
      if (n === 'tr') row = []
      if (n === 'tc') {
        value = ''
        index = row.length
      }
      if (n === 'p' && value) value += '\n'
    } else {
      if (n === 'si') value = ''
      if (n === 'row') row = []
      if (n === 'c') {
        value = ''
        index = tag.attributes.r ? column(tag.attributes.r) : row.length
        type = tag.attributes.t
      }
      if (n === 'mergeCell') {
        const [first, last] = tag.attributes.ref.split(':')
        const line = table[Number(first.replace(/[A-Z]/g, '')) - 1]
        if (line && last && first.replace(/[A-Z]/g, '') === last.replace(/[A-Z]/g, '')) {
          const start = column(first),
            end = column(last)
          for (let i = start + 1; i <= end; i++)
            if (!line[i] && line[start]) {
              budget.chars -= line[start].length
              check(budget.chars >= 0)
              line[i] = line[start]
            }
        }
      }
    }
    if (n === 't' || n === 'v') capture = true
  })
  parser.on('text', (s) => {
    if (capture) value += s
    check(value.length <= 4000)
  })
  parser.on('closetag', (tag) => {
    depth--
    const n = local(tag.name)
    if (n === 't' || n === 'v') capture = false
    if (kind === 'word' && n === 'tbl') inside = false
    if (kind === 'word' && !inside) return
    if (n === 'si' && kind === 'shared') shared.push(value)
    if (n === 'c' || n === 'tc') {
      check(index < 64)
      if (type === 's') {
        check(shared[Number(value)] !== undefined)
        value = shared[Number(value)]
      }
      row[index] = value.trim()
    }
    if (n === 'row' || n === 'tr') {
      check(table.length < 1000)
      budget.chars -= row.reduce((sum, v) => sum + v.length + 4, 0)
      check(budget.chars >= 0)
      table.push(Array.from(row, (v) => v || ''))
    }
  })
  parser.write(data).close()
  return tables
}
export async function readTables(file: Buffer, ext: string) {
  check(file.length <= 2 * 1024 * 1024)
  if (ext === 'csv') {
    const data = new TextDecoder('utf-8', { fatal: true }).decode(file)
    const delimiter = data
      .split(/\r?\n/)
      .slice(0, 20)
      .some((line) => line.includes(';'))
      ? ';'
      : ','
    const rows: Table = parse(data, {
      delimiter,
      bom: true,
      relax_column_count: true,
      skip_empty_lines: true,
      max_record_size: 16000,
      to: 1001,
    })
    check(rows.length <= 1000 && rows.every((r) => r.length <= 64))
    return [rows]
  }
  const zip = await fromBufferPromise(file, { strictFileNames: true })
  const parts = new Map<string, string>()
  let total = 0
  try {
    check(zip.entryCount <= 300)
    for await (const entry of zip.eachEntry()) {
      const path = entry.fileName
      total += entry.uncompressedSize
      check(
        total <= 8 * 1024 * 1024 &&
          !entry.isEncrypted() &&
          !/vba|\.bin$|embeddings|externalLinks/i.test(path),
      )
      if (!/^(word\/document|xl\/(sharedStrings|worksheets\/sheet\d+))\.xml$/.test(path)) continue
      check(!parts.has(path))
      parts.set(path, (await buffer(await zip.openReadStreamPromise(entry))).toString('utf8'))
    }
  } finally {
    zip.close()
  }
  const budget = { chars: 3000000 }
  const shared: string[] = []
  if (parts.has('xl/sharedStrings.xml')) xml(parts.get('xl/sharedStrings.xml')!, 'shared', shared)
  const tables =
    ext === 'docx'
      ? xml(parts.get('word/document.xml') || '', 'word', [])
      : [...parts]
          .filter(([p]) => p.startsWith('xl/worksheets/'))
          .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
          .flatMap(([, s]) => xml(s, 'sheet', shared, budget))
  check(tables.length && tables.length <= 30 && JSON.stringify(tables).length <= 3000000)
  return tables
}
const keys = [
  'number',
  'section',
  'title',
  'hours',
  'date',
  'actual',
  'homework',
  'type',
  'note',
] as const
const labels = [
  '№ урока',
  'Раздел',
  'Тема урока',
  'Часы',
  'Дата план',
  'Дата факт',
  'Домашнее задание',
  'Тип занятия',
  'Примечание',
]
export function csv(rows: Lesson[]) {
  return (
    '\ufeff' +
    [labels, ...rows.map((x) => keys.map((k) => String(x[k])))]
      .map((r) =>
        r
          .map((s) => '"' + (/^[\s]*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"')
          .join(';'),
      )
      .join('\r\n')
  )
}
export function xlsx(rows: Lesson[]) {
  const zip = new ZipFile(),
    out = buffer(zip.outputStream)
  const ns = 'http://schemas.openxmlformats.org/'
  const add = (path: string, data: string) => zip.addBuffer(Buffer.from(data), path)
  const rel = (type: string, path: string) =>
    `<Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="rId1" Type="${ns}officeDocument/2006/relationships/${type}" Target="${path}"/></Relationships>`
  add(
    '[Content_Types].xml',
    `<Types xmlns="${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
  )
  add('_rels/.rels', rel('officeDocument', 'xl/workbook.xml'))
  add('xl/_rels/workbook.xml.rels', rel('worksheet', 'worksheets/sheet1.xml'))
  add(
    'xl/workbook.xml',
    `<workbook xmlns="${ns}spreadsheetml/2006/main" xmlns:r="${ns}officeDocument/2006/relationships"><sheets><sheet name="КТП" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  )
  const data = [labels, ...rows.map((x) => keys.map((k) => String(x[k])))]
    .map(
      (r) =>
        '<row>' +
        r
          .map(
            (s) =>
              '<c t="inlineStr"><is><t>' +
              s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') +
              '</t></is></c>',
          )
          .join('') +
        '</row>',
    )
    .join('')
  add(
    'xl/worksheets/sheet1.xml',
    `<worksheet xmlns="${ns}spreadsheetml/2006/main"><sheetData>${data}</sheetData></worksheet>`,
  )
  zip.end()
  return out
}
