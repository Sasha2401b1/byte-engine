import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { setup } from './helpers.ts'
import { Storage, project, digest } from '../src/studio/model.ts'
import { sync, restore, type Drive } from '../src/studio/drive.ts'
import { request, Queue } from '../src/studio/queue.ts'
import { context, generate } from '../src/studio/provider.ts'

test('Две копии, расход, контекст и недоступный Диск', async (t) => {
  const a = await setup(t),
    b = await setup(t)
  const store = new Storage(a.db, a.storage, 1)
  const image = await store.image(
    await sharp({ create: { width: 10, height: 10, channels: 3, background: 'blue' } })
      .png()
      .toBuffer(),
  )
  const ref = randomUUID()
  const p = project.parse({
    name: 'Этот остров',
    grade: 5,
    subject: 'it',
    series: 'Маяк',
    story: 'Путь',
    number: 2,
    scope: 'issue',
    pages: [
      {
        id: randomUUID(),
        art: image,
        sources: [image],
        layers: [{ text: 'Точка', type: 'text', x: 10, y: 15, w: 100, h: 50 }],
      },
    ],
    facts: [
      {
        id: randomUUID(),
        active: true,
        secret: false,
        from: 1,
        scope: 'story',
        text: 'Нашли ключ',
        source: 'Редактор',
        at: new Date().toISOString(),
        refs: [ref],
      },
    ],
    previous: 'На острове',
    confirmed: true,
    refs: [
      {
        id: ref,
        name: 'Лина',
        version: 2,
        approved: true,
        type: 'Герой',
        details: 'Синий шарф',
        images: [image],
      },
    ],
  })
  const key = (
    await a.db.query('INSERT INTO studio_projects(owner_id,body) VALUES(1,$1) RETURNING id', [p])
  ).rows[0].id
  const contents = new Map<string, { name: string; data: Buffer }>()
  const drive = {
    async list() {
      return [...contents].map(([id, f]) => ({ id, name: f.name, sha256Checksum: digest(f.data) }))
    },
    async upload(_: string, name: string, data: Buffer) {
      const id = randomUUID()
      contents.set(id, { name, data })
      return id
    },
    async read(id: string) {
      return contents.get(id)!.data
    },
    async meta(id: string) {
      return contents.get(id)
    },
    async folder() {},
  } as unknown as Drive
  const copy = await sync(store, drive, 'folder', key, 1)
  assert.equal((await sync(store, drive, 'folder', key, 1)).manifest, copy.manifest)
  assert.equal(contents.size, 2)
  const other = new Storage(b.db, b.storage, 1)
  const restored = await restore(other, drive, 'folder', copy.manifest)
  assert.notEqual(restored.project, key)
  const q = project.parse((await b.db.query('SELECT body FROM studio_projects')).rows[0].body)
  assert.equal(digest(await other.get(q.pages[0].art)), image)
  assert.deepEqual(q.pages[0].layers, p.pages[0].layers)
  assert.notEqual(q.refs[0].id, ref)
  assert.equal(q.facts[0].refs[0], q.refs[0].id)
  const task = request.parse({
    kind: 'chat',
    id: randomUUID(),
    project: key,
    rev: 1,
    model: 'fake',
    prompt: 'Как дальше?',
    references: [q.refs[0].id],
    reserve: 1,
  })
  const c = context(q, task, {})
  assert.match(c.prompt, /Нашли ключ/)
  assert.match(c.prompt, /На острове/)
  assert.deepEqual(c.images, [image])
  q.facts[0].secret = true
  assert.doesNotMatch(context(q, task, {}).prompt, /Нашли ключ|На острове/)
  assert.throws(() => context({ ...q, grade: 6, refs: [] }, task, {}))
  await assert.rejects(
    sync(
      store,
      {
        list: async () => {
          throw Error('offline')
        },
      } as unknown as Drive,
      'folder',
      key,
      1,
    ),
  )
  const old = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'mock'
  t.after(() => {
    if (old === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = old
  })
  const http = t.mock.method(globalThis, 'fetch', async (_: string, options: RequestInit) => {
    assert.ok(String(options.body).includes('data:image/png;base64,'))
    return new Response(
      'data: {"type":"response.output_text.delta","delta":"Саша, я готова"}\n\ndata: {"type":"response.completed","response":{"model":"fake","usage":{"total_tokens":25}}}\n',
    )
  })
  const queue = new Queue(a.db, a.storage)
  queue.handlers.chat = generate
  await a.db.query('INSERT INTO studio_preferences(owner_id,prefs) VALUES(1,$1)', [
    { run: 1, issue: 1, month: 1 },
  ])
  task.references = [ref]
  task.signature = context(p, task, {}).signature
  await Promise.all([queue.enqueue(1, task), queue.enqueue(1, task)])
  await assert.rejects(queue.enqueue(1, { ...task, id: randomUUID() }), /лимиты/)
  await queue.tick()
  const jobs = (await a.db.query('SELECT * FROM studio_jobs')).rows
  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].result.usage.total_tokens, 25)
  assert.equal(http.mock.calls.length, 1)
})

test('Диапазон страниц резервируется целиком, ошибки и обрыв не повторяются', async (t) => {
  const ctx = await setup(t)
  const old = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'mock'
  t.after(() => {
    if (old === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = old
  })
  const bytes = await sharp({ create: { width: 60, height: 60, channels: 3, background: 'cyan' } })
    .png()
    .toBuffer()
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    if (calls === 2) return new Response('', { status: 403 })
    if (calls === 3) throw Error('offline')
    return Response.json({ data: [{ b64_json: bytes.toString('base64') }], usage: { total_tokens: 5 } })
  })
  const p = project.parse({
    name: 'Дорога',
    series: 'Тест',
    story: 'Путь',
    number: 1,
    subject: 'it',
    grade: 5,
    script: 'Экспедиция',
    scriptApproved: true,
    pages: Array.from({ length: 3 }, () => ({ id: randomUUID() })),
  })
  const key = (
    await ctx.db.query('INSERT INTO studio_projects(owner_id,body) VALUES(1,$1) RETURNING id', [p])
  ).rows[0].id
  const queue = new Queue(ctx.db, ctx.storage)
  queue.handlers.image = generate
  const tasks = p.pages.map((page) => {
    const task = request.parse({
      kind: 'image',
      id: randomUUID(),
      page: page.id,
      model: 'fake',
      project: key,
      rev: 1,
      reserve: 1,
    })
    return { ...task, signature: context(p, task, {}).signature }
  })
  await ctx.db.query('INSERT INTO studio_preferences(owner_id,prefs) VALUES(1,$1)', [
    { run: 1, issue: 2, month: 3 },
  ])
  await assert.rejects(queue.batch(1, tasks), /лимиты/)
  assert.equal((await ctx.db.query('SELECT * FROM studio_jobs')).rowCount, 0)
  await ctx.db.query('UPDATE studio_preferences SET prefs=$1', [{ run: 1, issue: 3, month: 3 }])
  await queue.batch(1, tasks)
  await queue.batch(1, tasks)
  for (const _ of tasks) await queue.tick()
  await ctx.restart()
  assert.deepEqual(
    (await ctx.db.query('SELECT status FROM studio_jobs ORDER BY status')).rows.map((r) => r.status),
    ['done', 'failed', 'unknown'],
  )
  assert.equal(calls, 3)
})
