import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { build } from '../src/core/app.ts'
import { settings } from '../src/core/config.ts'
import { connect } from '../src/core/database.ts'
import { chromium } from 'playwright-core'
import test from 'node:test'

test('Каталог 1.2.2 целиком на стенде без статической копии', async (t) => {
  assert.match(process.env.PGDATABASE ?? '', /_test$/)
  assert.match(process.env.PGHOST ?? '', /^\//)
  const db = connect()
  const app = await build({ ...settings(), legacy: undefined, log: false }, db)
  t.after(() => app.close())
  const base = await app.listen({ host: '127.0.0.1', port: 0 })
  const get = async (path: string): Promise<Buffer> => {
    const r = await fetch(base + '/' + path, { redirect: 'manual' })
    if (r.status === 302) {
      const p = r.headers.get('location')!
      assert.match(p, /^\/[a-z0-9_-]/i)
      return get(p.slice(1)) as Promise<Buffer>
    }
    assert.equal(r.status, 200, path)
    return Buffer.from(await r.arrayBuffer())
  }
  const home = (await get('')).toString()
  assert.equal(home.match(/<article class="card /g)?.length, 260)
  const entries = await db.query('SELECT entry FROM imports')
  assert.equal(entries.rowCount, 262)
  const counts = async () =>
    (
      await db.query(`SELECT
 coalesce(sum(hits) FILTER(WHERE d.kind='comic' AND m.kind='c'),0)::int comics,
 coalesce(sum(hits) FILTER(WHERE d.kind IN ('page','pdf') AND m.kind<>'c'),0)::int lessons,
 coalesce(sum(hits) FILTER(WHERE d.kind='comic' AND m.kind<>'c'),0)::int incorrect
 FROM daily_statistics d JOIN materials m ON m.id=d.material WHERE site=1`)
    ).rows[0]
  const before = await counts()
  for (const row of entries.rows) await get(row.entry)
  // Последние записи очереди завершаются уже после HTTP-ответа.
  let after = await counts()
  for (
    let i = 0;
    i < 100 &&
    after.comics + after.lessons + after.incorrect - before.comics - before.lessons - before.incorrect <
      262;
    i++
  ) {
    await new Promise((resolve) => setTimeout(resolve, 30))
    after = await counts()
  }
  assert.equal(after.incorrect, before.incorrect)
  assert.equal(after.comics - before.comics, 20)
  assert.equal(after.lessons - before.lessons, 242)
  const files = await db.query(
    "SELECT material_id,position,sha256 FROM attachments a JOIN files f ON f.id=a.file_id WHERE f.format!='comic'",
  )
  assert.equal(files.rowCount, 296)
  for (const row of files.rows)
    assert.equal(
      createHash('sha256')
        .update(await get('attachment/' + row.material_id + '/' + row.position))
        .digest('hex'),
      row.sha256,
    )
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const failures: string[] = []
  page.on('pageerror', (e) => failures.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) failures.push(r.url())
  })
  await page.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(base + '/')
      ? route.continue()
      : route.abort(),
  )
  await page.goto(base)
  await page.evaluate(() => {
    localStorage.setItem('byte-znaniy:favorites:1', '["5-it-train"]')
    localStorage.setItem('byteznaniy-5-it-train-v1-page', '3')
  })
  for (const width of [360, 390, 1366]) {
    await page.setViewportSize({ width, height: 830 })
    await page.goto(base + '/?saved=1#materials')
    await page.waitForSelector('[data-id="5-it-train"] [aria-pressed=true]')
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      String(width),
    )
  }
  for (const path of [
    'collection/5-it-train.html',
    'collection/5-it-info.html',
    'comics/vrata/',
    'comics/signal/',
    'comics/stupeni/',
    'comics/white-v5/',
    'lessons/videos.html',
    'lessons/internet.html',
  ]) {
    await page.goto(base + '/' + path, { waitUntil: 'networkidle' })
    if (path.startsWith('collection/'))
      await page.waitForSelector('.sheet:not([hidden]) img:nth-child(12)', { timeout: 5000 })
    if (path.includes('5-it-info')) {
      await page.click('#mode')
      await page.waitForSelector('.sheet:not([hidden]) .transcript', { timeout: 4000 })
    }
    if (path.includes('train')) assert.equal(await page.inputValue('#page'), '3')
  }
  assert.deepEqual(failures, [])
})
