import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import { setup } from './helpers.ts'
import { composite } from '../src/studio/render.ts'
const base = '/admin2401/studio'
test('Студия: одна страница, история, выпуск, пересборка и отзыв', async (t) => {
  const ctx = await setup(t),
    { request } = ctx,
    h = await ctx.login()
  const post = async (path: string, data: object, status = 200) =>
    (await request(base + path, 'POST', data, h, status)).json()
  await request(base + '/list', 'GET', undefined, {}, 401)
  await request(base + '/save', 'POST', {}, { cookie: h.cookie }, 403)
  const png = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#135482' } })
    .png()
    .toBuffer()
  const art = (
    await request(base + '/image', 'POST', png, { ...h, 'content-type': 'application/octet-stream' })
  ).json().sha
  const body = {
    name: 'Маяк',
    series: 'Острова',
    story: 'Курс',
    number: 1,
    subject: 'it',
    grade: 5,
    pages: [
      {
        id: randomUUID(),
        art,
        approved: true,
        layers: [{ type: 'bubble', text: 'Вперёд!', x: 90, y: 90, w: 300, h: 90 }],
      },
    ],
  }
  const project = await post('/save', { body })
  const job = randomUUID()
  const payload = { id: job, kind: 'build', project: project.id, rev: 1 }
  await post('/jobs', payload)
  await post('/jobs', payload)
  let result
  for (let i = 0; i < 100; i++) {
    const jobs = (await request(base + '/jobs/' + project.id, 'GET', undefined, h)).json()
    assert.equal(jobs.length, 1)
    if (jobs[0].status === 'failed') assert.fail(jobs[0].error)
    if (jobs[0].status === 'done') {
      result = jobs[0].result
      break
    }
    await delay(150)
  }
  assert.ok(result)
  for (const key of ['pdf', 'zip', 'mp4'])
    await request(base + '/file/' + result[key], 'GET', undefined, {}, 401)
  assert.ok(!(await request('/')).body.includes(body.name))
  const { id } = await post('/publish', { job, revision: 1, confirm: true })
  assert.ok((await request('/')).body.includes(body.name))
  const url = '/comics-reader/' + id + '/1/1.webp'
  await request(url)
  await post('/save', { ...project, body: { ...body, name: 'Черновик' } })
  await post('/save', { ...project, body }, 409)
  await post('/publish', { job, revision: 1, confirm: true }, 409)
  await request(url)
  await request(
    '/admin2401/materials/' + id,
    'PUT',
    {
      title: body.name,
      description: '',
      subject: 'it',
      grade: 5,
      kind: 'c',
      fileId: result.fileId,
      lesson: '',
      date: '',
      language: 'ru',
      status: 'draft',
      revision: 1,
    },
    h,
  )
  await ctx.restart()
  await request(url, 'GET', undefined, {}, 404)
  assert.equal(
    (await request(base + '/version/' + project.id + '/1', 'GET', undefined, h)).json().name,
    body.name,
  )
})
test('Маска сохраняет исходные пиксели вне выделения', async () => {
  const make = (color: string) =>
    sharp({ create: { width: 1200, height: 900, channels: 4, background: color } })
      .png()
      .toBuffer()
  const mask = await sharp(await make('#00000000'))
    .composite([
      {
        input: Buffer.from(
          '<svg width="100" height="100"><rect width="100" height="100" fill="white"/></svg>',
        ),
        left: 0,
        top: 0,
      },
    ])
    .png()
    .toBuffer()
  const img = await composite(await make('red'), await make('blue'), mask)
  const data = await sharp(img).raw().toBuffer()
  assert.equal(data[2], 255)
  assert.equal(data[400], 255)
})
