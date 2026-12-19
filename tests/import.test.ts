import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { setup, pdf } from './helpers.ts'
import { hash } from '../scripts/source.ts'

test('Импорт двух PDF, диапазона уроков и конфликт после ручного изменения', async (t) => {
  const ctx = await setup(t)
  const schema = (await ctx.db.query('SELECT current_schema() AS name')).rows[0].name
  assert.match(schema, /^test_[a-f0-9]+$/)
  const path = await mkdtemp(join(tmpdir(), 'source-'))
  t.after(() => rm(path, { recursive: true }))
  await mkdir(join(path, 'collection'))
  await mkdir(join(path, 'lessons/files'), { recursive: true })
  const downloads = []
  for (const caption of ['first', 'second']) {
    const b = pdf(caption),
      sha256 = hash(b)
    await writeFile(join(path, 'lessons/files', sha256.slice(0, 20) + '.bin'), gzipSync(b))
    downloads.push({ path: 'materials/' + caption + '.pdf', caption, bytes: b.length, sha256, pages: 1 })
  }
  const c = {
    id: 'sample',
    entry: 'collection/sample.html',
    title: 'Исходник',
    kind: 'n',
    grade: 7,
    subject: 'it',
    lessonNumber: '3–4',
    format: 'pdf',
    assets: [],
    downloads,
  }
  await writeFile(join(path, c.entry), '')
  await writeFile(join(path, 'index.html'), '<article data-id="sample"></article>')
  await writeFile(
    join(path, 'collection/catalog.json'),
    JSON.stringify({ schemaVersion: 1, subjects: {}, kinds: {}, items: [c] }),
  )
  function run(code: number) {
    const result = spawnSync(process.execPath, ['scripts/import.ts', 'import', path], {
      env: { ...process.env, PGOPTIONS: '-c search_path=' + schema, BYTE_STORAGE: ctx.storage },
      encoding: 'utf8',
    })
    assert.equal(result.status, code, result.stderr)
    return JSON.parse(result.stdout.split('\n')[1])
  }
  assert.equal(run(0).inserted, 1)
  assert.equal(run(0).inserted, 0)
  const h = await ctx.login()
  const [card] = (await ctx.request('/admin2401/materials', 'GET', undefined, h)).json()
  assert.equal(card.lessons[0].lesson, 4)
  assert.equal(card.attachments.length, 2)
  await ctx.request(
    '/admin2401/materials/sample',
    'PUT',
    {
      ...c,
      entry: undefined,
      id: undefined,
      format: undefined,
      lessonNumber: undefined,
      assets: undefined,
      downloads: undefined,
      language: 'ru',
      description: '',
      title: 'Правка',
      date: '',
      lesson: 3,
      status: 'published',
      revision: 1,
      fileId: card.fileId,
    },
    h,
  )
  assert.deepEqual(run(2).conflicts, ['sample'])
  assert.ok((await ctx.request('/')).body.includes('Правка'))
  assert.equal((await ctx.db.query('SELECT * FROM attachments')).rowCount, 2)
})
