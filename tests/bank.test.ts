import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { digest } from '../src/auth/access.ts'
import { setup } from './helpers.ts'
import { question, validate, modes, tools, learner } from '../src/assessment/model.ts'
import { generate, grade, permute, work } from '../src/assessment/builder.ts'
import { encode, decode, csv, table } from '../src/assessment/transfer.ts'
import { ZipFile } from 'yazl'
import { buffer } from 'node:stream/consumers'
import sharp from 'sharp'
const basic = {
  title: 'Логика и множества',
  level: 1,
  mode: 'single',
  points: 1,
  options: ['Нет', 'Да'],
  answers: ['2'],
  flags: ['shuffle'],
  comment: 'private-918',
}
const program = {
  input: 'Два целых',
  output: 'Сумма',
  reference: 'secret-ref',
  languages: [
    { name: 'Python 3.12', starter: '  print()' },
    { name: 'C++20', starter: 'int main(){}' },
  ],
  seconds: 2,
  memory: 128,
  compare: 'tokens',
  partial: true,
  approved: true,
  tests: [
    ['2 3', '5'],
    ['-4 4', '0'],
    ['0 7', '7'],
  ].map(([input, output], i) => ({ input, output, weight: 1, open: i === 0 })),
}
const task = { title: 'Сумма', mode: 'programming', program, level: 2, points: 3 }
const scale = [
  { from: 0, grade: '2' },
  { from: 50, grade: '3' },
  { from: 70, grade: '4' },
  { from: 90, grade: '5' },
]
test('21 способ ответа, схемы блоков, ключи, порядок и шкала', () => {
  for (const mode of Object.keys(modes)) {
    const q = question.parse({
      ...basic,
      mode,
      requirements: 'PDF',
      criteria: [{ label: 'Метод', points: 1 }],
      blocks: [
        { tool: 'image', value: 'фото' },
        { tool: 'code', value: 'print(2)' },
        { tool: 'media', value: '/audio.mp3' },
      ],
      box: [0, 0, 0.4, 0.6],
      program: mode === 'programming' ? program : undefined,
      answers:
        mode === 'boolean'
          ? ['Верно']
          : ['match', 'groups', 'order', 'parts'].includes(mode)
            ? ['2', '1']
            : ['2'],
    })
    validate(q, true)
    assert.doesNotMatch(JSON.stringify(learner(q)), /private-918|secret-ref|answers|box|-4 4/)
  }
  for (const tool of Object.keys(tools)) {
    if (['area', 'programming'].includes(tool)) continue
    const q = question.parse({ ...basic, blocks: [{ tool, value: '/x' }] })
    validate(q, true)
    assert.throws(() => validate(q, true, [tool]))
  }
  const p = permute(question.parse(basic), 5)
  assert.equal(p.options[+p.answers[0] - 1], 'Да')
  const w = work.parse({
    title: 'Контроль',
    mode: 'Тест',
    minutes: 5,
    attempts: 1,
    pass: 50,
    scale,
    variants: [[{ id: 1, rev: 1, points: 10 }]],
  })
  assert.deepEqual(
    [4, 5, 7, 9, 10].map((n) => grade(w, n).grade),
    ['2', '3', '4', '5', '5'],
  )
  assert.throws(() => work.parse({ ...w, scale: scale.toReversed() }))
  for (const change of [{ output: null }, { stale: true }, { weight: -1 }])
    assert.throws(() =>
      validate(
        question.parse({
          ...task,
          program: { ...program, tests: [{ ...program.tests[0], ...change }] },
        }),
        true,
      ),
    )
  assert.throws(
    () =>
      validate(
        question.parse({
          ...task,
          program: { ...program, tests: [...program.tests, { ...program.tests[0], output: '4' }] },
        }),
        true,
      ),
    /Противоречие/,
  )
})
test('Генератор, ограничения, сохранение пробелов и безопасная таблица', () => {
  const g = { kind: 'numbers', seed: 25, min: 0, max: 1, count: 10, length: 1 }
  assert.equal(generate(g).missing, 8)
  const d = { ...g, min: -100, max: 100, length: 2, nonzero: true }
  assert.deepEqual(generate(d), generate(d))
  assert.ok(
    generate(d).tests.every((t) => !t.open && t.output === null && t.input.split(' ')[1] !== '0'),
  )
  for (const t of generate({ ...d, kind: 'sequence', low: 1 }).tests) {
    const [len, values] = t.input.split('\n')
    assert.equal(+len, values.split(' ').length)
  }
  const rows = [['=1', '  "x"\n007 ', '', '-2', "'=2"]]
  assert.deepEqual(table(csv(rows), ';'), rows)
})
test('Круговой перенос, отклонение неизвестной версии', async () => {
  const q = question.parse(task)
  for (const format of ['csv', 'xlsx', 'zip', 'json']) {
    const encoded = await encode([q], format)
    assert.deepEqual((await decode(encoded, format, [])).rows, [q])
  }
  const zip = new ZipFile(),
    out = buffer(zip.outputStream)
  const rows = [
    ['Вопрос', 'Тип', 'Варианты', 'Ответы', 'Баллы', 'Уровень'],
    ['Столица', 'short', '', 'Москва', '1', '1'],
  ]
  zip.addBuffer(
    Buffer.from(
      '<w:document><w:tbl>' +
        rows
          .map(
            (r) =>
              '<w:tr>' +
              r.map((v) => '<w:tc><w:p><w:r><w:t>' + v + '</w:t></w:r></w:p></w:tc>').join('') +
              '</w:tr>',
          )
          .join('') +
        '</w:tbl></w:document>',
    ),
    'word/document.xml',
  )
  zip.end()
  const doc = await out
  const parsed = await decode(doc, 'docx', [])
  assert.deepEqual(question.parse(parsed.rows[0]).answers, ['Москва'])
  await assert.rejects(decode(doc, 'zip', []))
  await assert.rejects(decode(Buffer.from('{"schema":"bad","items":[1]}'), 'json', []))
})
test('Банк · 1000 карточек, 10 × 20, права, редакции, три предмета, PDF и перезапуск', async (t) => {
  const ctx = await setup(t),
    { db, request } = ctx,
    admin = await ctx.login(),
    base = '/cabinet/bank'
  await db.query(`INSERT INTO accounts(login,status) VALUES('teacher2','active'),('teacher3','active'),('pupil4','active');
 INSERT INTO memberships SELECT id,1,CASE WHEN id<4 THEN 'Teacher' ELSE 'Student' END FROM accounts WHERE id>1;
 INSERT INTO school_years(name,starts,ends,days,zone,state) VALUES('2026','2026-09-01','2027-05-31',5,'Europe/Moscow','active');
 INSERT INTO school_classes(year,grade,letter) VALUES(1,8,'А');
 INSERT INTO teaching(room,subject,teacher,subgroup,weekly,hours) VALUES(1,'it',2,'',1,34),(1,'math',3,'',1,34)`)
  const session = async (id: number) => {
    const key = randomUUID()
    await db.query(
      "INSERT INTO sessions(administrator,digest,expires_at) VALUES($1,$2,now()+interval '1 hour')",
      [id, digest(key)],
    )
    return { cookie: '__Host-byte=' + key, 'x-csrf-token': digest('csrf:' + key) }
  }
  const a = await session(2),
    b = await session(3),
    student = await session(4)
  const post = async (op: string, data: object = {}, h = a, status = 200) =>
    (await request(base, 'POST', { op, ...data }, h, status)).json()
  for (const [key, name] of [
    ['craft', 'Технология'],
    ['proj', 'Проект'],
    ['geo8', 'География 8'],
  ]) {
    await request('/cabinet/structure', 'POST', { op: 'subject', key, name }, admin)
    await request(
      '/cabinet/structure',
      'POST',
      { op: 'assign', room: 1, subject: key, teacher: 2, weekly: 1, hours: 34, subgroup: '' },
      admin,
    )
  }
  await post('configure', { tool: 'area', enabled: true, recommended: ['craft', 'geo8'] }, admin)
  await post('configure', { tool: 'area', enabled: false, recommended: [] }, a, 403)
  assert.equal((await post('context')).loads.length, 4)
  await request(base, 'POST', { op: 'list' }, { cookie: a.cookie }, 403)
  await post('context', {}, student, 403)
  const save = (data: object, load = 1, h = a, kind = 'question') =>
    post('save', { data, load, state: 'ready', kind }, h)
  const item = await save(basic)
  const started = performance.now()
  for (let n = 0; n < 10; n++) {
    const data = Array.from({ length: 100 }, (_, j) =>
      question.parse({
        ...basic,
        title: 'Логика ' + (n * 100 + j),
        topics: ['Логика'],
        level: 1 + (j % 3),
        mode: j % 2 ? 'multiple' : 'single',
      }),
    )
    const d = {
      file: (await encode(data, 'json')).toString('base64'),
      format: 'json',
      load: n === 9 ? 3 : 1,
    }
    const r = await post('import', d)
    assert.deepEqual(r.errors, [])
    const result = await post('import', { ...d, confirm: r.hash })
    if (n === 9) {
      assert.equal((await post('import', d)).errors.length, 100)
      await post('undo', { batch: result.batch }, b, 400)
    }
  }
  const search = performance.now()
  const rows = await post('list', {
    kind: 'question',
    query: 'логика',
    level: 2,
    mode: 'multiple',
    page: 2,
  })
  assert.equal(rows.length, 25)
  const build = performance.now(),
    rule = { load: 1, count: 10, quota: [10, 7, 3], seed: 23, repeat: false, topic: 'Логика' }
  const variants = await post('assemble', rule)
  t.diagnostic(
    'мс · импорт ' +
      Math.round(search - started) +
      ' поиск ' +
      Math.round(build - search) +
      ' сборка ' +
      Math.round(performance.now() - build) +
      ' RSS МБ ' +
      Math.round(process.memoryUsage().rss / 1048576),
  )
  assert.deepEqual(variants, await post('assemble', rule))
  assert.equal(new Set(variants.flat().map((r: any) => r.id)).size, 200)
  await post('assemble', { ...rule, topic: 'нет' }, a, 400)
  const buildWork = (refs: object[][], load = 1, h = a) =>
    save(
      { title: 'Итоговая', mode: 'Тест', minutes: 45, attempts: 1, pass: 50, scale, variants: refs },
      load,
      h,
      'work',
    )
  await buildWork(variants.slice(0, 2))
  const picture =
    'data:image/png;base64,' +
    (
      await sharp({ create: { width: 100, height: 64, channels: 3, background: '#38a' } })
        .png()
        .toBuffer()
    ).toString('base64')
  const area = {
    title: 'Укажите объект',
    mode: 'area',
    level: 1,
    points: 1,
    blocks: [{ tool: 'image', value: picture, markers: [[0.3, 0.6]] }],
    box: [0.125, 0.25, 0.5, 0.75],
  }
  for (const load of [3, 5]) {
    const pic = await save(area, load)
    const order = await save(
      { ...basic, mode: 'order', options: ['Сборка', 'Разметка'], answers: ['2', '1'] },
      load,
    )
    const sheet = await buildWork(
      [
        [
          { ...pic, points: 1 },
          { ...order, points: 1 },
        ],
      ],
      load,
    )
    assert.doesNotMatch(
      (await request(base + '/preview?id=' + sheet.id, 'GET', undefined, a)).body,
      /0\.125/,
    )
  }
  await post('configure', { tool: 'area', enabled: false, recommended: [] }, admin)
  await post('save', { data: area, kind: 'question', load: 3, state: 'ready' }, a, 400)
  const imported = {
    load: 4,
    format: 'zip',
    file: (
      await encode(
        [
          question.parse({
            ...basic,
            title: 'Проект-архив',
            blocks: [{ tool: 'image', value: picture, markers: [[0.3, 0.6]] }],
          }),
        ],
        'zip',
      )
    ).toString('base64'),
  }
  const check = await post('import', imported)
  const { batch } = await post('import', { ...imported, confirm: check.hash })
  assert.equal((await post('undo', { batch })).count, 1)
  await post('undo', { batch }, a, 400)
  const essay = await save(
    {
      title: 'Метод',
      level: 1,
      points: 2,
      mode: 'essay',
      criteria: [{ label: 'Обоснование', points: 2 }],
    },
    4,
  )
  await buildWork([[{ ...essay, points: 2 }]], 4)
  const math = await save({ ...basic, blocks: [{ tool: 'formula', value: '\\frac{1}{2}' }] }, 2, b)
  await buildWork([[{ ...math, points: 1 }]], 2, b)
  await post('get', item, b, 403)
  await post('get', item, student, 403)
  await request(base + '/export', 'POST', { ids: [item.id], format: 'zip' }, b, 403)
  const trace = await save({
    ...basic,
    title: 'Чтение',
    mode: 'trace',
    blocks: [{ tool: 'code', value: '  print("<script>")' }],
  })
  const code = await save(task)
  const sheet = await buildWork([
    [
      { ...item, points: 1 },
      { ...trace, points: 1 },
      { ...code, points: 3 },
    ],
  ])
  const page = base + '/preview?id=' + sheet.id
  await request(page, 'GET', undefined, student, 403)
  await request(page + '&view=key', 'GET', undefined, b, 403)
  const html = (await request(page, 'GET', undefined, a)).body
  assert.match(html, /2 3/)
  assert.doesNotMatch(html, /-4 4|0 7|secret-ref|private-918|<script>/)
  await post('save', {
    ...item,
    kind: 'question',
    state: 'ready',
    load: 1,
    data: { ...basic, title: 'Другое' },
  })
  await post('save', { ...item, kind: 'question', state: 'ready', load: 1, data: basic }, a, 409)
  assert.equal((await request(page, 'GET', undefined, a)).body, html)
  const pdf = await request(base + '/pdf?id=' + sheet.id, 'GET', undefined, a)
  const text = execFileSync('pdftotext', ['-', '-'], { input: pdf.rawPayload }).toString()
  assert.match(text, /Итоговая/)
  assert.doesNotMatch(text, /private-918|-4 4|secret-ref/)
  await post('share', { id: item.id, login: 'teacher3', shared: false, copy: false, edit: false })
  await post('get', { id: item.id }, b)
  await post('copy', { id: item.id, load: 2 }, b, 403)
  const old = await post('get', item)
  await post('save', { ...old, rev: 2, state: 'draft' })
  assert.equal((await post('get', { id: item.id })).data.title, basic.title)
  await db.query('INSERT INTO teaching_team(load,teacher) VALUES(1,3)')
  await post('share', { id: sheet.id, login: 'teacher3', shared: false, copy: false, edit: true })
  const shared = await post('get', sheet, b)
  const secret = await save({ ...basic, title: 'Личный' })
  shared.data.variants[0][0].id = secret.id
  await post('save', shared, b, 403)
  await ctx.restart()
  assert.equal((await request(page, 'GET', undefined, a)).body, html)
})

import { evaluate, weighted, compareOutput } from '../src/assessment/grading.ts'
test('Внутренний контракт без исполнения, частичные баллы и нормализация', async () => {
  assert.ok(compareOutput('a\r\nb', 'a\nb', 'exact'))
  assert.ok(compareOutput('  a  b', 'a\nb', 'tokens'))
  assert.equal(weighted(question.parse(task), [true, true, false]), 2)
  assert.equal(evaluate(question.parse({ ...basic, mode: 'range', tolerance: 0.1 }), ['2,1']), 1)
  assert.equal(
    evaluate(
      question.parse({
        ...basic,
        mode: 'short',
        answers: ['нет', 'да'],
        flags: ['punctuation', 'spaces'],
      }),
      [' ДА!'],
    ),
    1,
  )
  assert.equal(
    evaluate(question.parse({ ...basic, mode: 'multiple', answers: ['1', '2'], flags: ['partial'] }), [
      '2',
    ]),
    0.5,
  )
})
