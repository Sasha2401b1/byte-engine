import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from '../src/core/app.ts'
import { settings } from '../src/core/config.ts'
import { connect } from '../src/core/database.ts'
import { Catalog } from '../src/publishing/repository.ts'
import { Files } from '../src/publishing/files.ts'

// Только одноразовая копия полного каталога 1.2.2.
test('Шесть видов публикаций, старый снимок и общий PDF', async (t) => {
  assert.equal(process.env.PGDATABASE, 'catalog_review_test')
  assert.match(process.env.PGHOST ?? '', /^\//)
  const legacy = await mkdtemp(join(tmpdir(), 'old-site-'))
  const cfg = { ...settings(), legacy, log: false }
  let db = connect(),
    app = await build(cfg, db)
  t.after(async () => {
    await app.close()
    await rm(legacy, { recursive: true })
  })
  await mkdir(join(legacy, 'collection'))
  const ids = [
    'pdf-tech-7-026-lesson',
    '6-it-measure-tasks',
    '6-tech-device-sketch',
    'types',
    '5-it-train',
    'vrata',
  ]
  const paths = new Map<string, string[]>()
  for (const id of ids) {
    await writeFile(join(legacy, 'collection', id + '.html'), 'obsolete')
    const urls = new Set(['/collection/' + id + '.html'])
    for (const { path } of (
      await db.query(
        `SELECT entry AS path FROM imports WHERE material_id=$1 UNION SELECT path FROM source_links WHERE material_id=$1 AND NOT EXISTS(SELECT FROM source_links b WHERE b.path=source_links.path AND b.material_id<>$1) UNION SELECT 'attachment/'||material_id||'/'||position FROM attachments JOIN files ON files.id=file_id WHERE material_id=$1 AND format='pdf'`,
        [id],
      )
    ).rows)
      urls.add('/' + path)
    if (id === '5-it-train') urls.add('/comics-reader/' + id + '/1/1.webp')
    if (id === 'vrata')
      for (const { path } of (
        await db.query(
          'SELECT path FROM resources WHERE owner_id=(SELECT file_id FROM materials WHERE id=$1) LIMIT 3',
          [id],
        )
      ).rows)
        urls.add('/' + path)
    paths.set(id, [...urls])
  }
  async function check(live: boolean) {
    const items = (await app.inject('/collection/catalog.json')).json().items
    for (const [id, urls] of paths) {
      assert.equal(
        items.some((m: { id: string }) => m.id === id),
        live,
        id,
      )
      for (const url of urls) {
        const res = await app.inject(url)
        assert.ok(
          live ? [200, 302].includes(res.statusCode) : res.statusCode === 404,
          url + ' ' + res.statusCode,
        )
        assert.notEqual(res.body, 'obsolete')
      }
    }
    assert.equal((await app.inject('/attachment/map/1')).statusCode, 200)
  }
  await check(true)
  for (const [status, trashed] of [
    ['draft', false],
    ['draft', true],
    ['draft', false],
    ['published', false],
  ] as const) {
    const catalog = new Catalog(db, new Files(db, cfg.storage))
    for (const c of await catalog.list(false)) {
      if (ids.includes(c.id)) await catalog.save({ ...c, status, trashed }, c.id)
    }
    await check(status === 'published')
    await app.close()
    db = connect()
    app = await build(cfg, db)
    await check(status === 'published')
  }
})
