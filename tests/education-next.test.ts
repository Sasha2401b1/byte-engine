import test from 'node:test'
import assert from 'node:assert/strict'
import { ZipFile } from 'yazl'
import { buffer } from 'node:stream/consumers'
import { readTables } from '../src/education/files.ts'
import { setup, pdf } from './helpers.ts'
import { digest } from '../src/auth/access.ts'
import { randomUUID } from 'node:crypto'

test('Многострочные заголовки Excel, объединённые ячейки Word, диапазон уроков и даты 1904', async (t) => {
  const zip = new ZipFile(),
    data = buffer(zip.outputStream)
  zip.addBuffer(Buffer.from('<workbook><workbookPr date1904="1"/></workbook>'), 'xl/workbook.xml')
  zip.addBuffer(
    Buffer.from(`<worksheet><row r="2"><c r="A2"><v>№</v></c><c><v>Тема</v></c><c><v>Часы</v></c><c><v>7-А</v></c></row>
 <row r="3"><c r="D3"><v>План</v></c><c><v>Факт</v></c></row>
 <row><c><v>1–2</v></c><c><v>Связь</v></c><c><v>2</v></c><c><v>44804;44805</v></c></row>
 <mergeCell ref="A2:A3"/><mergeCell ref="D2:E2"/></worksheet>`),
    'xl/worksheets/sheet1.xml',
  )
  zip.addBuffer(
    Buffer.from('<w:tbl><w:tr><w:tc><w:gridSpan w:val="2"/><w:t>Даты</w:t></w:tc></w:tr></w:tbl>'),
    'word/document.xml',
  )
  zip.end()
  const file = await data
  assert.deepEqual(await readTables(file, 'docx'), [[['Даты', 'Даты']]])
  const meta = { epoch1904: false }
  const [table] = await readTables(file, 'xlsx', meta)
  assert.ok(meta.epoch1904)
  assert.equal(table[1][4], '7-А')
  assert.equal(table[2][0], '№')
  const ctx = await setup(t),
    admin = await ctx.login()
  await ctx.db.query(seed)
  const payload = {
    ...meta,
    targets: [{ load: 1, rev: 0, columns: { number: 0, title: 1, hours: 2, date: 3 } }],
    table,
    start: 4,
    confirm: true,
  }
  const rows = (await ctx.request('/cabinet/import', 'POST', payload, admin)).json().results[0].rows
  assert.deepEqual(
    rows.map((x: any) => [x.number, x.hours, x.date]),
    [
      [1, 1, '2026-09-01'],
      [2, 1, '2026-09-02'],
    ],
  )
})
const seed = `INSERT INTO school_years(name,starts,ends,days,zone,state) VALUES('2026','2026-09-01','2027-05-31',5,'Europe/Moscow','active');
INSERT INTO school_classes(year,grade,letter) VALUES(1,7,'А'),(1,7,'Б');
INSERT INTO teaching(room,subject,teacher,subgroup,weekly,hours) VALUES(1,'it',1,'',1,34),(2,'it',1,'',1,34)`
