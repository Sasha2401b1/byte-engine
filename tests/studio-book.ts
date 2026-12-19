import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { setup } from './helpers.ts'
import { Storage, project } from '../src/studio/model.ts'
import { assemble } from '../src/studio/render.ts'
test('32 страницы, закрытые сборки и 384 фрагмента', async (t) => {
  const { db, storage } = await setup(t)
  const s = new Storage(db, storage, 1)
  const p = project.parse({
    name: 'Маяк',
    story: 'Первая линия',
    subject: 'it',
    series: 'Берег',
    grade: 5,
    number: 1,
    pages: Array.from({ length: 32 }, (_, i) => ({
      id: randomUUID(),
      approved: true,
      layers: [{ type: 'caption', text: 'Страница ' + (i + 1), x: 10, y: 15, w: 800, h: 120 }],
    })),
  })
  const r = await assemble(s, storage, p, new AbortController().signal)
  assert.equal(new Set(r.png).size, 32)
  assert.equal((await db.query('SELECT * FROM fragments WHERE comic_id=$1', [r.fileId])).rowCount, 384)
  for (const [key, program, args, expected] of [
    ['pdf', 'pdfinfo', [], /Pages:\s+32/],
    ['mp4', 'ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,duration'], /duration=96/],
  ] as const) {
    const path = join(storage, 'check.' + key)
    await writeFile(path, await s.get(r[key]))
    const output = execFileSync(program, [...args, path]).toString()
    assert.match(output, expected)
    assert.doesNotMatch(output, /codec_type=audio/)
  }
})
