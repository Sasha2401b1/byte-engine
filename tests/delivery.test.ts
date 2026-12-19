import test from 'node:test'
import assert from 'node:assert/strict'
import { school } from './delivery-school.ts'
test('Назначение, конкурентное начало, сдача, публикация и права', async (t) => {
  const { ctx, base, headers, post, assign, target, save, questions } = await school(t)

  const [delivery, other] = await assign([target, { ...target, load: 2, closes: '2036-01-01T12:00' }])
  await save(
    { title: 'Правка', level: 1, points: 1, mode: 'short', answers: ['SECRET'] },
    'question',
    1,
    questions[0],
  )
  const {
      cards: [card],
    } = await post(5, 'list'),
    seat = card.id
  assert.equal(card.remaining, 1)
  await ctx.request(base, 'POST', { op: 'list' }, {}, 401)
  await ctx.request(base, 'POST', { op: 'list' }, { cookie: headers(2).cookie }, 403)
  await post(3, 'report', { delivery }, 403)
  await post(6, 'start', { seat, ordinal: 1 }, 403)
  await post(105, 'start', { seat, ordinal: 1 }, 403)
  const [a, b] = await Promise.all([1, 2].map(() => post(5, 'start', { seat, ordinal: 1 })))
  assert.equal(a.id, b.id)
  assert.equal(a.questions.length, 20)
  assert.equal(a.questions[0].mode, 'single')
  assert.doesNotMatch(JSON.stringify(a), /SECRET|explanation|criteria/)
  const data = { attempt: a.id, seat }
  const draft = { ...data, version: 0, position: 0, answer: { value: ['1'] } }
  await post(5, 'save', draft)
  await post(5, 'save', draft)
  await post(5, 'save', { ...draft, answer: { value: ['2'] } }, 409)
  await post(2, 'pause', { delivery })
  await post(5, 'submit', { ...data, version: 1 }, 400)
  await post(2, 'continue', { delivery })
  for (let i = 1; i < 20; i++) await post(5, 'save', { ...draft, version: i, position: i })
  await post(5, 'submit', { ...data, version: 20 })
  await post(5, 'submit', { ...data, version: 20 })
  assert.equal((await post(5, 'list')).cards[0].result, undefined)
  await post(2, 'publish', { delivery })
  const { result } = (await post(5, 'list')).cards[0]
  assert.equal(result.grade, '5')
  assert.equal(result.details[0].key, undefined)
  await post(2, 'close', { delivery })
  assert.equal((await post(5, 'list')).cards[0].result.details[0].key, undefined)
  await post(2, 'close', { delivery: other })
  assert.deepEqual((await post(5, 'list')).cards[0].result.details[0].key, ['1'])
  assert.equal((await post(2, 'report', { delivery })).stats.Проверено, 1)
  assert.equal((await post(2, 'compare', { deliveries: [delivery, other], by: 'Класс' })).length, 2)
  await post(3, 'compare', { deliveries: [delivery, other], by: 'Класс' }, 403)
  const csv = await ctx.request(
    base + '/export',
    'POST',
    { deliveries: [delivery], columns: ['Логин', 'Оценка'], format: 'csv' },
    headers(2),
  )
  assert.match(csv.body, /"demo5";"5"/)
})

import { transaction } from '../src/core/database.ts'
import { expire } from '../src/assessment/delivery.ts'
import { sheet } from '../src/education/files.ts'
import sharp from 'sharp'
import { execFileSync } from 'node:child_process'
test('Проект, вложение, программа, комментарии, пересмотр и повторное завершение', async (t) => {
  const { ctx, post, assign, target, save, make, questions, base, headers } = await school(t)
  const p = await save({
    title: 'Сумма',
    level: 1,
    points: 1,
    mode: 'programming',
    program: {
      manual: true,
      approved: false,
      seconds: 1,
      memory: 128,
      compare: 'exact',
      partial: false,
      languages: [{ name: 'JavaScript', starter: '' }],
      input: 'a b',
      output: 's',
      reference: 'SECRET',
      tests: [{ input: 'SECRET', output: null, open: false, weight: 1 }],
    },
  })
  const w = await make([questions[0], { ...p, points: 1 }])
  const [delivery] = await assign([{ ...target, students: [5, 6] }], w)
  const seat = (await post(5, 'list')).cards[0].id
  const start = await post(5, 'start', { seat, ordinal: 1 })
  assert.doesNotMatch(JSON.stringify(start), /SECRET/)
  const ref = { seat, attempt: start.id }
  const answer = { language: 'JavaScript', value: ['  // текст\n    a + b'] }
  await post(5, 'save', { ...ref, version: 0, position: 1, answer })
  await post(5, 'save', { ...ref, version: 1, position: 0, answer: { value: ['1'] } })
  await ctx.restart()
  assert.deepEqual((await post(5, 'resume', ref)).answers[1], answer)
  await post(5, 'submit', { ...ref, version: 2 })
  await post(2, 'publish', { delivery })
  assert.equal((await post(5, 'list')).cards[0].result, undefined)
  const mark = {
    ...ref,
    delivery,
    position: 1,
    version: 2,
    points: 1,
    note: 'SECRET',
    comment: 'Принято',
    reason: '',
  }
  await post(2, 'mark', mark)
  await post(2, 'mark', { ...mark, version: 3, points: 0 }, 400)
  const card = (await post(5, 'list')).cards[0]
  assert.equal(card.result.points, 2)
  assert.doesNotMatch(JSON.stringify(card), /SECRET/)
  await post(2, 'mark', { ...mark, version: 3, points: 0.5, reason: 'Пересмотр' })
  await post(2, 'revoke', { delivery })
  assert.equal((await post(5, 'list')).cards[0].result, undefined)
  const file = await save(
    {
      title: 'Проект',
      level: 1,
      points: 2,
      mode: 'file',
      criteria: [
        { label: 'Текст', points: 1 },
        { label: 'Фото', points: 1 },
      ],
      requirements: 'Сдайте фото',
    },
    'question',
    4,
  )
  const [project] = await assign(
    [{ ...target, load: 4, students: [5] }],
    await make([{ ...file, points: 2 }], 4),
  )
  const student = (await post(5, 'list')).cards[0].id
  const item = {
    seat: student,
    attempt: (await post(5, 'start', { seat: student, ordinal: 1 })).id,
    position: 0,
  }
  const png = await sharp({ create: { width: 20, height: 30, channels: 3, background: 'blue' } })
    .png()
    .toBuffer()
  await post(5, 'upload', { ...item, version: 0, file: Buffer.from('MZbad').toString('base64') }, 400)
  await post(5, 'upload', { ...item, version: 0, file: png.toString('base64') })
  await post(5, 'save', { ...item, version: 1, answer: { value: ['Пояснение'] } })
  await ctx.db.query("UPDATE attempts SET deadline=now()-interval '1 second' WHERE id=$1", [
    item.attempt,
  ])
  await Promise.all([transaction(ctx.db, expire), transaction(ctx.db, expire)])
  assert.equal(
    (
      await ctx.db.query("SELECT FROM delivery_history WHERE candidate=$1 AND action='Таймер'", [
        student,
      ])
    ).rowCount,
    1,
  )
  await post(6, 'file', { ...item, delivery: project }, 403)
  await post(3, 'file', { ...item, delivery: project }, 403)
  const result = await ctx.request(base, 'POST', { ...item, op: 'file', delivery: project }, headers(2))
  assert.equal((await sharp(result.rawPayload).metadata()).width, 20)
  await post(2, 'mark', { ...mark, ...item, delivery: project, points: 2, rubric: [1, 1] })
  await post(2, 'publish', { delivery: project })
  assert.equal((await post(5, 'list')).cards[0].result.grade, '5')
  if (process.env.DELIVERY_DUMP) {
    const schema = (await ctx.db.query('SELECT current_schema() name')).rows[0].name
    execFileSync('pg_dump', [
      '-Fc',
      '-n',
      schema,
      '-f',
      process.env.DELIVERY_DUMP,
      process.env.PGDATABASE!,
    ])
    t.diagnostic(schema)
  }
})
test('Бумажная ведомость, импорт, повтор, откат и конфликт', async (t) => {
  const { post, assign, target, ctx, base, headers } = await school(t)
  const [delivery] = await assign([{ ...target, students: [5, 6] }])
  const seat = (await post(5, 'list')).cards[0].id
  const write = { delivery, values: [{ seat, value: '17' }] }
  const { batch } = await post(2, 'paper', write)
  await post(2, 'paper', write, 400)
  const data = await ctx.request(
    base + '/export',
    'POST',
    { deliveries: [delivery], columns: ['Логин', 'Баллы'], format: 'xlsx' },
    headers(2),
  )
  await post(2, 'undo', { delivery, batch })
  const input = { delivery, file: data.rawPayload.toString('base64'), format: 'xlsx' }
  assert.equal((await post(2, 'preview', input)).preview.length, 1)
  const imported = await post(2, 'import', input)
  await post(2, 'paper', { ...write, replace: true })
  await post(2, 'undo', { delivery, batch: imported.batch }, 400)
  assert.equal((await ctx.db.query('SELECT FROM attempts')).rowCount, 0)
  const duplicate = await sheet([
    ['Имя', 'Баллы'],
    ['demo5', '15'],
    ['demo5', '16'],
  ])
  await post(2, 'preview', { ...input, file: duplicate.toString('base64') }, 400)
})
import { assess, round } from '../src/assessment/grading.ts'
import { question } from '../src/assessment/model.ts'
test('Границы, ноль, пустая строка и округление', () => {
  const q = question.parse({
    title: 'Число',
    mode: 'range',
    level: 1,
    points: 2,
    answers: ['0'],
    tolerance: 0.1,
  })
  for (const value of ['0', '0,1', '-0.1']) assert.equal(assess(q, { value: [value] }).points, 2)
  for (const value of ['', '0,101', '0x0']) assert.equal(assess(q, { value: [value] }).points, 0)
  assert.equal(round(1.005), 1.01)
})
test('Пересдача, продление, средний результат и запрет пропусков', async (t) => {
  const { post, assign, target, settings, work, ctx, headers, base } = await school(t)
  const [delivery] = await assign([{ ...target, students: [5] }], work, {
    ...settings,
    attempts: 2,
    change: true,
    skip: false,
    back: false,
    policy: 'average',
    publish: 'auto',
  })
  await post(2, 'extend', { delivery, minutes: 5 })
  const seat = (await post(5, 'list')).cards[0].id
  const first = await post(5, 'start', { seat, ordinal: 1 })
  assert.ok(Date.parse(first.deadline) - first.now >= 2999000)
  const ref = { seat, attempt: first.id }
  await post(5, 'submit', { ...ref, version: 0 }, 400)
  const answer = { value: ['1'] }
  await post(5, 'save', { ...ref, version: 0, position: 1, answer }, 400)
  for (let i = 0; i < 20; i++) await post(5, 'save', { ...ref, version: i, position: i, answer })
  await post(5, 'save', { ...ref, version: 20, position: 0, answer }, 400)
  await post(5, 'submit', { ...ref, version: 20 })
  const second = await post(5, 'start', { seat, ordinal: 2 })
  assert.notEqual(first.questions[0].title, second.questions[0].title)
  for (let i = 0; i < 20; i++)
    await post(5, 'save', {
      seat,
      attempt: second.id,
      version: i,
      position: i,
      answer: { value: ['2'] },
    })
  await post(5, 'submit', { seat, attempt: second.id, version: 20 })
  assert.equal((await post(5, 'list')).cards[0].result.points, 10)
  for (const format of ['json', 'pdf', 'xlsx']) {
    const data = await ctx.request(
      base + '/export',
      'POST',
      { deliveries: [delivery], columns: ['ФИО', 'Оценка'], format },
      headers(2),
    )
    assert.ok(data.rawPayload.length > 20)
  }
})
import { createHash } from 'node:crypto'
import { mkdir, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
test('Копия локального MP4 переживает удаление исходного ресурса', async (t) => {
  const { ctx, post, save, make, target, assign, settings } = await school(t)
  const path = 'materials/example.mp4'
  const q = await save({
    title: 'Цвет',
    mode: 'media',
    blocks: [{ tool: 'media', value: '/' + path }],
    level: 1,
    points: 1,
    answers: ['синий'],
  })
  const w = await make([{ ...q, points: 1 }])
  await post(2, 'assign', { item: w.id, rev: w.rev, settings, targets: [target] }, 400)
  const file = join(ctx.storage, 'sample.mp4')
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=blue:s=64x64:d=0.1',
    '-an',
    '-c:v',
    'mpeg4',
    file,
  ])
  const data = await import('node:fs/promises').then((fs) => fs.readFile(file))
  const sha = createHash('sha256').update(data).digest('hex')
  const dir = join(ctx.storage, 'resources')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, sha), data)
  await ctx.db.query('INSERT INTO resources(path,sha256,bytes) VALUES($1,$2,$3)', [
    path,
    sha,
    data.length,
  ])
  await assign([{ ...target, students: [5] }], w)
  await unlink(join(dir, sha))
  const seat = (await post(5, 'list')).cards[0].id
  const start = await post(5, 'start', { seat, ordinal: 1 })
  assert.equal(start.questions[0].blocks[0].value, data.toString('base64'))
})
import { validateSTL } from '../src/assessment/delivery.ts'
test('ASCII STL с одной гранью, лишней командой и неверным числом', () => {
  const model =
    'solid box\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid box'
  validateSTL(model)
  assert.throws(() => validateSTL(model.replace('endloop', 'endloop run')))
  assert.throws(() => validateSTL(model.replace('1 0 0', 'NaN 0 0')))
})
