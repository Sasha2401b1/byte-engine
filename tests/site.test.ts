import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, pdf, fields } from './helpers.ts'
import { settings } from '../src/core/config.ts'
const base = '/admin2401'
test('Старые адреса, проверка Host и регламентные работы', async (t) => {
  const ctx = await setup(t)
  const { request } = ctx
  for (const p of ['/admin', '/admin/login', '/panel/panel.js'])
    await request(p, 'GET', undefined, {}, 404)
  await request('/', 'GET', undefined, { host: 'unknown.invalid' }, 421)
  const h = await ctx.login()
  const file = (
    await request(base + '/pdf', 'POST', pdf(), { ...h, 'content-type': 'application/pdf' })
  ).json()
  const { id } = (
    await request(
      base + '/materials',
      'POST',
      { ...fields, fileId: file.fileId, status: 'published' },
      h,
    )
  ).json()
  const path = '/collection/' + id + '.html'
  await request(path)
  await request(
    base + '/account/site',
    'POST',
    {
      maintenance: true,
      registration: false,
      retention: 90,
      message: '<script>пример</script>',
      analytics: { ya: '', ga: '', yandex: false, google: false },
    },
    h,
  )
  await ctx.restart()
  for (const p of [
    '/',
    path,
    '/attachment/' + id + '/1',
    '/collection/catalog.json',
    '/comics-reader/a',
    '/comics/a',
    '/assets/catalog.css',
    '/unknown',
  ]) {
    const r = await request(p, 'GET', undefined, {}, 503)
    assert.equal(r.headers['retry-after'], '300')
    assert.equal(r.headers['cache-control'], 'no-store')
    assert.match(r.body, /&lt;script&gt;/)
  }
  await request(base + '/login')
  await request(base + '/materials', 'GET', undefined, h)
  assert.match(String((await request(path, 'GET', undefined, h)).headers['cache-control']), /no-store/)
  await request(base + '/pdf', 'POST', pdf('second'), { ...h, 'content-type': 'application/pdf' })
})
test('Настраиваемая панель', async (t) => {
  try {
    for (const p of ['/admin', '/panel', '/a/b', '/../x', '/assets', '/Bad']) {
      process.env.ADMIN_PATH = p
      assert.throws(settings)
    }
    process.env.ADMIN_PATH = '/office7'
    const { request } = await setup(t)
    await request(base + '/login', 'GET', undefined, {}, 404)
    assert.match((await request('/office7/login')).body, /office7\/static/)
  } finally {
    delete process.env.ADMIN_PATH
  }
})
