import { execFileSync } from 'node:child_process'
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
async function group(t: import('node:test').TestContext) {
  const ctx = await setup(t),
    admin = await ctx.login()
  await ctx.db.query(
    seed +
      `;
 INSERT INTO accounts(login,status) VALUES('editorTwo','active'),('pupilOne','active'),('pupilTwo','active');
 INSERT INTO memberships VALUES(2,1,'Teacher'),(3,1,'Student'),(4,1,'Student');
 INSERT INTO enrolments(year,room,student) VALUES(1,1,3),(1,2,4)`,
  )
  async function session(id: number) {
    const key = randomUUID()
    await ctx.db.query(
      "INSERT INTO sessions(administrator,digest,expires_at) VALUES($1,$2,now()+interval '1 hour')",
      [id, digest(key)],
    )
    return { cookie: '__Host-byte=' + key, 'x-csrf-token': digest('csrf:' + key) }
  }
  const structure = (body: unknown, status = 200) =>
    ctx.request('/cabinet/structure', 'POST', body, admin, status)
  const calendar = async () => {
    const dates = (
      await ctx.db.query("SELECT (now() AT TIME ZONE 'Europe/Moscow')::date::text AS today")
    ).rows[0]
    const range = (
      await ctx.db.query(
        'UPDATE school_years SET starts=$1::date-30,ends=$1::date+100 WHERE id=1 RETURNING starts::text,ends::text',
        [dates.today],
      )
    ).rows[0]
    Object.assign(workload, range)
  }
  const workload = {
    op: 'workload',
    load: 1,
    teacher: 1,
    editors: [2],
    subgroup: '',
    weekly: 2,
    hours: 68,
    starts: '2026-09-01',
    ends: '2027-05-31',
    suspended: false,
  }
  return {
    ctx,
    admin,
    structure,
    workload,
    calendar,
    editor: await session(2),
    a: await session(3),
    b: await session(4),
  }
}
test('Переименование, архив, выпуск, сроки и отзыв совместной нагрузки', async (t) => {
  const { ctx, admin, structure, workload, editor, calendar } = await group(t)
  await calendar()
  const entry = (status = 200) => ctx.request('/cabinet?load=1', 'GET', undefined, editor, status)
  await entry(403)
  await structure({ ...workload, ends: workload.starts })
  await entry(403)
  await structure(workload)
  assert.match((await entry()).body, /7-А/)
  await ctx.request('/cabinet?load=2', 'GET', undefined, editor, 403)
  await structure({ ...workload, suspended: true })
  await entry(403)
  await structure(workload)
  const change = { op: 'classEdit', room: 1, label: '11-В', mentor: 2, archived: false }
  await structure(change)
  assert.match((await entry()).body, /11-В/)
  await structure({ ...change, archived: true })
  await entry(403)
  await structure(change)
  await structure({ ...workload, editors: [] })
  await entry(403)
  await structure({ op: 'graduate', room: 1 })
  assert.equal(
    (await ctx.db.query('SELECT FROM enrolments WHERE graduated AND departed IS NOT NULL')).rowCount,
    1,
  )
  await ctx.request('/cabinet', 'GET', undefined, admin)
  await structure({
    op: 'subjectEdit',
    key: 'it',
    name: 'Информатика',
    abbreviation: 'Инф.',
    description: 'Описание',
    first: 5,
    last: 11,
    active: false,
  })
  await structure(
    { op: 'assign', room: 2, teacher: 2, subject: 'it', subgroup: '', weekly: 2, hours: 68 },
    403,
  )
  await ctx.db.query("UPDATE school_years SET starts='2026-09-01',ends='2027-05-31' WHERE id=1")
  const p = {
    op: 'period',
    year: 1,
    name: 'Каникулы',
    starts: '2026-11-02',
    ends: '2026-11-05',
    closed: true,
  }
  await structure(p)
  await structure({ ...p, op: 'periodEdit', period: 1, remove: false, ends: '2026-11-06' })
  await structure({ ...p, op: 'periodEdit', period: 1, remove: true })
  assert.equal((await ctx.db.query('SELECT FROM school_periods')).rowCount, 0)
})

test('Два преподавателя объединяют независимые правки и разрешают конфликт одной темы', async (t) => {
  const { ctx, admin, structure, workload, editor, calendar } = await group(t)
  await calendar()
  await structure(workload)
  const sync = async (user: typeof editor, rev: number, fields: object, extra = {}) =>
    (
      await ctx.request(
        '/cabinet/plan',
        'POST',
        {
          op: 'sync',
          load: 1,
          rev,
          rows: [{ number: 1, title: 'План', hours: 1, ...fields }],
          ...extra,
        },
        user,
      )
    ).json()
  await sync(admin, 0, {})
  await sync(admin, 1, { homework: 'Пример' })
  assert.equal((await sync(editor, 1, { note: 'Уточнить' })).rev, 3)
  assert.equal((await sync(editor, 1, { note: 'Уточнить' })).rev, 3)
  const current = (await ctx.db.query('SELECT content FROM plan_versions WHERE revision=3')).rows[0]
    .content[0]
  assert.equal(current.homework, 'Пример')
  assert.equal(current.note, 'Уточнить')
  const conflict = await sync(editor, 1, { note: 'Вариант' })
  assert.equal(conflict.conflicts[0].key, '1.note')
  assert.equal(
    (await sync(editor, 1, { note: 'Вариант' }, { seen: 3, chosen: { '1.note': 'mine' } })).rev,
    4,
  )
  assert.equal(
    (await sync(editor, 1, { note: 'Другое' }, { seen: 3, chosen: { '1.note': 'mine' } })).seen,
    4,
  )
})
test('Печать параллелей А4 и проверка текста многостраничного PDF', async (t) => {
  const { ctx, admin, editor, a } = await group(t)
  for (const load of [1, 2])
    await ctx.request(
      '/cabinet/plan',
      'POST',
      {
        op: 'save',
        rev: 0,
        load,
        rows: Array.from({ length: 68 }, (_, n) => ({
          number: n + 1,
          title: 'Проверка кириллицы ' + (n + 1),
          hours: 1,
          date: '2026-09-01',
          homework: 'Подготовить задачу',
        })),
      },
      admin,
    )
  const data = {
    loads: [1, 2],
    teacher: 'Синтетический преподаватель',
    dates: false,
    landscape: true,
    top: 15,
    bottom: 15,
    left: 25,
    right: 12,
    format: 'pdf',
  }
  for (const user of [a, editor]) await ctx.request('/cabinet/print', 'POST', data, user, 403)
  const result = await ctx.request('/cabinet/print', 'POST', data, admin)
  const input = result.rawPayload
  assert.match(execFileSync('pdfinfo', ['-'], { input }).toString(), /841.* x 59[45].*A4/)
  const text = execFileSync('pdftotext', ['-layout', '-', '-'], { input }).toString()
  assert.match(text, /Проверка кириллицы 68/)
  assert.match(text, /7-А.*7-Б/)
  assert.doesNotMatch(text, /01\.09\.2026/)
  assert.match(text, /1\s*\/\s*[2-9]/)
  const html = await ctx.request(
    '/cabinet/print',
    'POST',
    { ...data, format: 'html', landscape: false, dates: true },
    admin,
  )
  assert.match(html.body, /01.09.2026/)
})
test('Закрытый PDF доступен только после открытия урока и отзывается без публикации', async (t) => {
  const { ctx, admin, editor, a, b } = await group(t)
  const upload = (user: typeof admin, status = 200) =>
    ctx.request(
      '/cabinet/attachment?load=1&label=lesson.pdf',
      'POST',
      pdf(),
      { ...user, 'content-type': 'application/pdf' },
      status,
    )
  await upload(a, 403)
  await upload(editor, 403)
  const { id } = (await upload(admin)).json()
  const url = '/cabinet/attachment/' + id
  const get = (user: typeof a, status = 200) => ctx.request(url, 'GET', undefined, user, status)
  await get(a, 403)
  const save = (load: number, rev: number, open: boolean, status = 200) =>
    ctx.request(
      '/cabinet/plan',
      'POST',
      { op: 'save', load, rev, rows: [{ number: 1, title: 'Опыт', hours: 1, files: [id], open }] },
      admin,
      status,
    )
  await save(2, 0, true, 409)
  await save(1, 0, false)
  await get(a, 403)
  await save(1, 1, true)
  assert.ok((await ctx.request('/cabinet?load=1', 'GET', undefined, a)).body.includes(url))
  const file = await get(a)
  assert.deepEqual(file.rawPayload, pdf())
  assert.match(file.headers['cache-control'] as string, /no-store/)
  await get(b, 403)
  await get(editor, 403)
  await ctx.request(url, 'GET', undefined, {}, 401)
  assert.equal((await ctx.db.query('SELECT FROM files')).rowCount, 0)
  await save(1, 2, false)
  await get(a, 403)
  await ctx.request('/cabinet/revoke-file', 'POST', { key: id, load: 1 }, admin)
  await get(admin, 403)
})
test('Повторная загрузка, выбранная замена и атомарный откат партии', async (t) => {
  const { ctx, admin } = await group(t)
  const upload = (title: string, rev: number) =>
    ctx.request(
      '/cabinet/import',
      'POST',
      {
        targets: [1, 2].map((load) => ({
          load,
          rev,
          replace: [1],
          columns: { number: 0, title: 1, hours: 2, date: 3 },
        })),
        table: [['1', title, '1', rev ? '02.09.2026' : '01.09.2026']],
        start: 1,
        confirm: true,
      },
      admin,
    )
  await upload('Первый', 0)
  await upload('Исправленный', 1)
  const latest = async () =>
    (
      await ctx.db.query(
        'SELECT DISTINCT ON(load) content FROM plan_versions ORDER BY load,revision DESC',
      )
    ).rows.map((r) => r.content[0])
  assert.ok((await latest()).every((x) => x.title === 'Исправленный' && x.date === '2026-09-01'))
  await ctx.request('/cabinet/plan', 'POST', { op: 'undoImport', load: 1, rev: 2 }, admin)
  assert.ok((await latest()).every((x) => x.title === 'Первый'))
  await upload('Третий', 3)
  await ctx.request('/cabinet/plan', 'POST', { op: 'save', load: 2, rev: 4, rows: [] }, admin)
  await ctx.request('/cabinet/plan', 'POST', { op: 'undoImport', load: 1, rev: 4 }, admin, 409)
  assert.equal((await latest())[0].title, 'Третий')
})
