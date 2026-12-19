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
test('Статистика различает выдачу, скачивание и технические запросы', async (t) => {
  const ctx = await setup(t)
  const h = await ctx.login(),
    { request } = ctx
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
  await request('/')
  await request('/', 'HEAD')
  await request('/', 'GET', undefined, h)
  await request('/', 'GET', undefined, { 'user-agent': 'Googlebot' })
  await request(path)
  await request(path + '?download=1')
  await request(path + '?download=1', 'GET', undefined, { range: 'bytes=1-5' })
  await request('/collection/missing.html', 'GET', undefined, {}, 404)
  await ctx.restart()
  const url = base + '/statistics?period='
  const rows = (await request(url + 'today', 'GET', undefined, h)).json()
  assert.deepEqual(rows.map((r: any) => r.kind_code).sort(), ['download', 'page', 'pdf'])
  assert.equal(
    rows.reduce((s: number, r: any) => s + r.hits, 0),
    3,
  )
  assert.match((await request(url + 'current&csv=1', 'GET', undefined, h)).body, /Кодирование/)
  for (const period of [
    'previous',
    'yesterday',
    'week',
    'month',
    'custom&from=2025-01-01&to=2025-12-20',
  ])
    await request(url + period, 'GET', undefined, h)
  await ctx.db.query('DROP TABLE daily_statistics')
  await request('/')
})
test('Счётчик суммирует повторные обращения при задержке записи', async (t) => {
  const ctx = await setup(t)
  const headers = await ctx.login()
  const client = await ctx.db.connect()
  // Имитируем занятый счётчик, сохраняя доступ к каталогу из других соединений.
  try {
    await client.query('BEGIN')
    await client.query('LOCK TABLE daily_statistics IN ACCESS EXCLUSIVE MODE')
    for (let batch = 0; batch < 40; batch++)
      await Promise.all(Array.from({ length: 30 }, () => ctx.request('/')))
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }
  const rows = (await ctx.request(base + '/statistics', 'GET', undefined, headers)).json()
  assert.equal(
    rows.reduce((sum: number, row: { hits: number }) => sum + row.hits, 0),
    1200,
  )
})
