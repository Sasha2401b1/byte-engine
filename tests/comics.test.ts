import test from 'node:test'
import assert from 'node:assert/strict'
import { makeArchive } from './fixture.ts'
import { setup, fields } from './helpers.ts'
test('ZIP из двух страниц, проверка, черновик, чтение фрагментов и отзыв', async (t) => {
  const ctx = await setup(t)
  const { login, request, db } = ctx
  const headers = await login()
  const upload = (data: Buffer, status = 200) =>
    request('/admin2401/comics', 'POST', data, { ...headers, 'content-type': 'application/zip' }, status)
  for (const fault of ['missing', 'extra', 'invalid', 'duplicate'])
    await upload(await makeArchive(fault), 400)
  const zip = await makeArchive()
  const unsafe = Buffer.from(
    zip.toString('latin1').replaceAll('pages/001/01.webp', '../xx/001/01.webp'),
    'latin1',
  )
  await upload(unsafe, 400)
  assert.equal((await db.query('SELECT * FROM comics')).rowCount, 0)
  const file = (await upload(zip)).json()
  assert.equal(file.pages, 2)
  assert.equal((await upload(zip)).json().fileId, file.fileId)
  assert.equal((await db.query('SELECT * FROM fragments')).rowCount, 24)
  const preview = '/admin2401/comics/' + file.fileId
  await request(preview, 'GET', undefined, {}, 401)
  await request(preview + '/1/1.webp', 'GET', undefined, {}, 401)
  await request(preview, 'GET', undefined, headers)
  const draft = { ...fields, fileId: file.fileId, kind: 'c' }
  const { id } = (await request('/admin2401/materials', 'POST', draft, headers)).json()
  const reader = '/comics-reader/' + id
  await request(reader, 'GET', undefined, {}, 404)
  const url = '/admin2401/materials/' + id
  await request(url, 'PUT', { ...draft, status: 'published', revision: 1 }, headers)
  assert.equal(
    (await request('/collection/' + id + '.html', 'GET', undefined, {}, 302)).headers.location,
    reader,
  )
  assert.match((await request(reader)).body, /из 2/)
  for (let p = 1; p <= 2; p++)
    for (let n = 1; n <= 12; n++) {
      const tile = await request(reader + '/' + p + '/' + n + '.webp')
      assert.equal(tile.rawPayload.toString('ascii', 8, 12), 'WEBP')
    }
  const stats = (await request('/admin2401/statistics', 'GET', undefined, headers)).json()
  assert.equal(stats.length, 1)
  assert.equal(stats[0].kind_code, 'comic')
  assert.equal(stats[0].hits, 1)
  await request(reader + '/1/13.webp', 'GET', undefined, {}, 400)
  await request(url, 'PUT', { ...draft, revision: 2 }, headers)
  await request(reader + '/2/1.webp', 'GET', undefined, {}, 404)
})
