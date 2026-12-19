import test from 'node:test'
import assert from 'node:assert/strict'
import { fields, pdf, setup } from './helpers.ts'
import { suggest, PDF_LIMIT } from '../src/publishing/pdf.ts'

test('Подсказки по тексту и отсутствие догадок для скана', () => {
  const result = suggest('1\nТема: Биты\nИнформатика\n7 класс\nУрок № 4\nДата 19.12.2026\nЛишняя строка')
  assert.equal(result.title, 'Биты')
  assert.equal(result.grade, '7')
  assert.equal(result.subject, 'it')
  assert.equal(result.lesson, '4')
  assert.equal(result.date, '2026-12-19')
  assert.equal(result.description.split('\n').length, 5)
  assert.deepEqual(JSON.parse(JSON.stringify(suggest(''))), { description: '' })
})
test('Миграции, вход, защищённые маршруты, истечение сессии, ограничение попыток', async (t) => {
  const { request, login, db, owner } = await setup(t)
  await request('/admin/materials', 'GET', undefined, {}, 401)
  await request('/admin/pdf', 'POST', pdf(), { 'content-type': 'application/pdf' }, 401)
  const headers = await login()
  await request('/admin/materials', 'POST', fields, { cookie: headers.cookie }, 403)
  await request('/admin/logout', 'POST', undefined, headers)
  await request('/admin/materials', 'GET', undefined, headers, 401)
  const next = await login()
  await db.query("UPDATE sessions SET expires_at=now()-interval '1 second'")
  await request('/admin/materials', 'GET', undefined, next, 401)
  const nonce = (await request('/admin/login')).cookies[0]
  const tokens = { cookie: nonce.name + '=' + nonce.value, 'x-csrf-token': nonce.value }
  for (const status of [401, 401, 429])
    await request('/admin/login', 'POST', { ...owner, password: 'wrong' }, tokens, status)
})
test('PDF, черновик, публикация, дубли, темы, новая сессия приложения, замена и снятие', async (t) => {
  const ctx = await setup(t)
  const { request, restart } = ctx
  const headers = await ctx.login()
  const upload = (data: Buffer, status = 200) =>
    request('/admin/pdf', 'POST', data, { ...headers, 'content-type': 'application/pdf' }, status)
  await upload(Buffer.alloc(PDF_LIMIT + 1), 413)
  await upload(Buffer.from('%PDF-1.4\ninvalid%%EOF'), 400)
  const blank = (await upload(pdf(''))).json()
  assert.equal(blank.suggestions.description, '')
  const first = (await upload(pdf())).json()
  assert.equal(first.suggestions.description, 'Materials for class 7')
  assert.equal((await upload(pdf())).json().fileId, first.fileId)
  const draft = { ...fields, fileId: first.fileId }
  const { id } = (await request('/admin/materials', 'POST', draft, headers)).json()
  const url = '/collection/' + id + '.html'
  const endpoint = '/admin/materials/' + id
  await request(url, 'GET', undefined, {}, 404)
  assert.ok(!(await request('/')).body.includes(id))
  assert.deepEqual(
    (await request('/admin/pdf/' + first.fileId, 'GET', undefined, headers)).rawPayload,
    pdf(),
  )
  await request('/admin/materials', 'POST', draft, headers, 409)
  await request('/admin/materials', 'POST', { ...draft, title: 'Другой урок', grade: 8 }, headers)
  await request('/admin/materials', 'POST', { ...draft, fileId: '../outside' }, headers, 400)
  const live = { ...draft, status: 'published', revision: 1, title: '<script> & Урок' }
  await request(endpoint, 'PUT', live, headers)
  await request(endpoint, 'PUT', live, headers, 409)
  const home = (await request('/index.html')).body
  assert.ok(home.includes('&lt;script&gt; &amp; Урок') && home.includes('data-id="' + id + '"'))
  assert.ok(
    (await request(url + '?download=1')).headers['content-disposition']?.startsWith('attachment'),
  )
  await restart('minimal')
  assert.ok((await request('/')).body.includes('Простой каталог'))
  assert.ok((await request('/')).body.includes(id))
  await restart()
  assert.deepEqual((await request(url)).rawPayload, pdf())
  await upload(Buffer.from('not pdf'), 400)
  assert.deepEqual((await request(url)).rawPayload, pdf())
  const replacement = pdf('Replacement')
  const second = (await upload(replacement)).json()
  const updated = { ...live, title: 'Новая версия', fileId: second.fileId, revision: 2 }
  await request(endpoint, 'PUT', updated, headers)
  assert.deepEqual((await request(url)).rawPayload, replacement)
  assert.ok((await request('/')).body.includes('Новая версия'))
  await request(endpoint, 'PUT', { ...updated, status: 'draft', revision: 3 }, headers)
  await request(url, 'GET', undefined, {}, 404)
  assert.ok(!(await request('/')).body.includes(id))
})
