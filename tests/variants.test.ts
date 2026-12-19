import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, fields, pdf } from './helpers.ts'

test('Общий PDF, порядок, параллели, корзина и возврат версии', async (t) => {
  const ctx = await setup(t),
    h = await ctx.login(),
    req = ctx.request
  const upload = async (v: string) =>
    (await req('/admin2401/pdf', 'POST', pdf(v), { ...h, 'content-type': 'application/pdf' })).json().fileId
  const a = await upload('A'),
    b = await upload('B')
  const body = {
    ...fields,
    status: 'published',
    fileId: a,
    section: 'А',
    attachments: [
      { fileId: a, label: 'A' },
      { fileId: b, label: 'B' },
    ],
    lessons: [{ subject: 'it', grade: 7, section: 'Б', lesson: 3, date: fields.date }],
  }
  const add = async (data: object) => (await req('/admin2401/materials', 'POST', data, h)).json().id
  const id = await add(body),
    variant = await add({ ...body, parent: id, section: 'Б', lessons: [] })
  const url = '/admin2401/materials/' + id
  assert.deepEqual((await req('/attachment/' + id + '/2')).rawPayload, pdf('B'))
  await req(url, 'PUT', { ...body, revision: 1, fileId: b, attachments: [body.attachments[1]] }, h)
  assert.deepEqual((await req('/collection/' + variant + '.html')).rawPayload, pdf('A'))
  await req('/attachment/' + id + '/2', 'GET', undefined, {}, 404)
  await req('/admin2401/previous/' + id, 'POST', { revision: 2 }, h)
  const list = (await req('/admin2401/materials', 'GET', undefined, h)).json()
  const c = list.find((v: { id: string }) => v.id === id)
  assert.equal(c.attachments.length, 2)
  assert.equal(c.lessons[0].section, 'Б')
  assert.equal(c.status, 'draft')
  await req(url, 'PUT', { ...body, revision: 3, trashed: true, status: 'draft' }, h)
  await req('/collection/' + id + '.html', 'GET', undefined, {}, 404)
  await req(url, 'PUT', { ...body, revision: 4 }, h)
  assert.deepEqual((await req('/collection/' + id + '.html')).rawPayload, pdf('A'))
})
