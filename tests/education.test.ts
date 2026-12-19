import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { buffer } from 'node:stream/consumers'
import { ZipFile } from 'yazl'
import { digest } from '../src/auth/access.ts'
import { readTables, xlsx, csv } from '../src/education/files.ts'
import { lesson } from '../src/education/plans.ts'
import { setup, pdf, fields } from './helpers.ts'
import { makeArchive } from './fixture.ts'

test('КТП · 100 учеников, параллели, права, расписание, версии и перезапуск', async (t) => {
  const ctx = await setup(t)
  const { db, request } = ctx,
    admin = await ctx.login()
  await request('/cabinet', 'GET', undefined, {}, 302)
  await request('/cabinet', 'GET', undefined, admin)
  await db.query(`INSERT INTO accounts(login,status) SELECT 'demo'||n,'active' FROM generate_series(1,102) n;
 INSERT INTO memberships SELECT id,1,CASE WHEN id<4 THEN 'Teacher' ELSE 'Student' END FROM accounts WHERE id>1`)
  const session = async (id: number) => {
    const key = randomUUID()
    await db.query(
      "INSERT INTO sessions(administrator,digest,expires_at) VALUES($1,$2,now()+interval '1 hour')",
      [id, digest(key)],
    )
    return { cookie: '__Host-byte=' + key, 'x-csrf-token': digest('csrf:' + key) }
  }
  const teacher = await session(2),
    other = await session(3),
    a = await session(4),
    b = await session(54)
  const structure = (data: unknown, status = 200) =>
    request('/cabinet/structure', 'POST', data, admin, status)
  await structure({
    op: 'year',
    name: '2026–2027',
    starts: '2026-09-01',
    ends: '2027-05-31',
    days: 5,
    zone: 'Europe/Moscow',
  })
  await structure({ op: 'state', year: 1, state: 'active' })
  await structure({
    op: 'period',
    year: 1,
    name: 'Праздник',
    starts: '2026-09-08',
    ends: '2026-09-08',
    closed: true,
  })
  for (const room of [1, 2]) {
    await structure({ op: 'room', year: 1, label: room === 1 ? '7-а' : '7 Б', mentor: 2 })
    await structure({
      op: 'assign',
      room,
      subject: 'it',
      teacher: 2,
      weekly: 1,
      hours: 34,
      subgroup: '',
    })
    await structure({
      op: 'enrol',
      room,
      students: Array.from({ length: 50 }, (_, i) => 4 + i + 50 * (room - 1)),
      remove: false,
    })
  }
  await structure({ op: 'room', year: 1, label: '7А', mentor: '' }, 409)
  await request('/cabinet', 'GET', undefined, admin)
  await request('/cabinet/structure', 'POST', {}, teacher, 403)
  await request('/cabinet/plan', 'POST', {}, { cookie: teacher.cookie }, 403)
  await request('/admin2401/studio', 'GET', undefined, teacher, 403)
  const file = Buffer.from(
    '№;Тема;Часы;7-А план;7-Б план\n' +
      Array.from({ length: 34 }, (_, i) =>
        [i + 1, 'Тема ' + (i + 1), 1, i ? '' : '01.09.2026', i ? '' : '02.09.2026'].join(';'),
      ).join('\n'),
  )
  const upload = (user: typeof a, status = 200) =>
    request(
      '/cabinet/file?load=1&ext=csv',
      'POST',
      file,
      { ...user, 'content-type': 'application/octet-stream' },
      status,
    )
  await upload(other, 403)
  const table = (await upload(teacher)).json().tables[0]
  const data = {
    targets: [1, 2].map((load) => ({
      load,
      rev: 0,
      columns: { number: 0, title: 1, hours: 2, date: load + 2 },
    })),
    table,
    start: 2,
    confirm: false,
  }
  const imp = (confirm: boolean, status = 200) =>
    request('/cabinet/import', 'POST', { ...data, confirm }, teacher, status)
  const preview = (await imp(false)).json().results
  assert.equal(preview[0].hours, 34)
  assert.equal((await db.query('SELECT FROM plan_versions')).rowCount, 0)
  await imp(true)
  await imp(true, 409)
  assert.equal((await db.query('SELECT DISTINCT programme FROM plan_versions')).rowCount, 1)
  const resources = []
  for (const comic of [false, true]) {
    const f = (
      await request(
        '/admin2401/' + (comic ? 'comics' : 'pdf'),
        'POST',
        comic ? await makeArchive() : pdf(),
        { ...admin, 'content-type': comic ? 'application/zip' : 'application/pdf' },
      )
    ).json()
    resources.push(
      (
        await request(
          '/admin2401/materials',
          'POST',
          { ...fields, kind: comic ? 'c' : 'n', fileId: f.fileId, status: 'published' },
          admin,
        )
      ).json().id,
    )
  }
  const edit = (body: unknown, status = 200) => request('/cabinet/plan', 'POST', body, teacher, status)
  const slot = {
    op: 'slot',
    load: 1,
    rev: 1,
    weekday: 2,
    period: 1,
    begins: '09:00',
    finishes: '09:45',
    parity: 0,
    location: '12',
  }
  await edit(slot)
  await edit({ ...slot, load: 2 }, 409)
  await edit({ ...slot, load: 2, weekday: 3 })
  const calc = (await edit({ op: 'calendar', load: 1, rev: 1, from: '2026-09-01' })).json()
  assert.equal(calc.rows[0].date, '2026-09-01')
  assert.equal(calc.rows[1].date, '2026-09-15')
  const rows = calc.rows
  Object.assign(rows[0], {
    open: true,
    materials: resources,
    homework: 'Решить пример',
    note: 'Закрытая заметка',
  })
  const save = { op: 'save', load: 1, rev: 1, rows }
  await request('/cabinet/plan', 'POST', save, other, 403)
  await request('/cabinet/plan', 'POST', save, a, 403)
  await edit(save)
  await edit(save, 409)
  const view = async (load: number, user: typeof a, status = 200) =>
    (await request('/cabinet?load=' + load, 'GET', undefined, user, status)).body
  const html = await view(1, a)
  assert.match(html, /Решить пример/)
  assert.doesNotMatch(html, /Закрытая заметка|demo|Тема 2/)
  for (const id of resources) assert.ok(html.includes('/collection/' + id + '.html'))
  await view(1, b, 403)
  await view(1, other, 403)
  assert.doesNotMatch(await view(2, b), /Решить пример|Тема 1/)
  await view(1, teacher)
  const download = (load: number, user: typeof a, status = 200, format = 'csv') =>
    request('/cabinet/export?load=' + load + '&format=' + format, 'GET', undefined, user, status)
  await download(1, a, 403)
  await download(1, other, 403)
  const before = await download(2, teacher)
  assert.match(before.body, /2026-09-02/)
  const prior = await view(2, teacher)
  rows[0].date = '2026-09-03'
  await edit({ ...save, rev: 2 })
  assert.equal((await download(2, teacher)).body, before.body)
  assert.equal(await view(2, teacher), prior)
  await ctx.restart()
  assert.match(await view(1, a), /03.09.2026/)
  assert.equal(
    (await readTables((await download(1, teacher, 200, 'xlsx')).rawPayload, 'xlsx'))[0].length,
    35,
  )
  await edit({ op: 'restore', revision: 1, load: 1, rev: 3 })
  assert.doesNotMatch(await view(1, a), /Решить пример/)
  await edit({ op: 'save', rows: [], load: 1, rev: 4 })
  assert.doesNotMatch((await download(1, teacher)).body, /Тема 1/)
  await structure({
    op: 'assign',
    room: 1,
    subject: 'it',
    teacher: 3,
    weekly: 2,
    hours: 68,
    subgroup: 'Практика',
  })
  await structure({ op: 'members', load: 3, students: [4] })
  await view(3, a)
  await view(3, b, 403)
  await structure({ op: 'enrol', room: 2, students: [4], remove: false })
  await view(3, a, 403)
  await view(1, a, 403)
  await structure({ op: 'state', year: 1, state: 'archive' })
  await edit({ ...save, rev: 5 }, 409)
  await view(2, b, 403)
})
test('КТП · 68 часов, DOCX, формулы, безопасный экспорт', async () => {
  const rows = Array.from({ length: 34 }, (_, i) =>
    lesson.parse({ number: i + 1, title: '=1+1', hours: 2 }),
  )
  assert.match(csv(rows), /"'=1\+1"/)
  const sheets = await readTables(await xlsx(rows), 'xlsx')
  assert.equal(
    sheets[0].slice(1).reduce((s, r) => s + Number(r[3]), 0),
    68,
  )
  async function zip(path: string, data: string) {
    const z = new ZipFile(),
      result = buffer(z.outputStream)
    z.addBuffer(Buffer.from(data), path)
    z.end()
    return result
  }
  const doc = await zip(
    'word/document.xml',
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Тема</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
  )
  assert.deepEqual(await readTables(doc, 'docx'), [[['Тема']]])
  await assert.rejects(
    readTables(await zip('xl/worksheets/sheet1.xml', '<row><c><f>1+1</f></c></row>'), 'xlsx'),
  )
})
