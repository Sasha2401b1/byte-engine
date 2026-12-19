import { randomUUID, createHash } from 'node:crypto'
import { join } from 'node:path'
import { mkdir, rm } from 'node:fs/promises'
import type { Pool } from 'pg'
import { transaction } from '../core/database.ts'
import { unpack } from './archive.ts'
export async function importComic(db: Pool, root: string, zip: Buffer) {
  const sha = createHash('sha256').update(zip).digest('hex')
  const id = randomUUID(),
    dir = join(root, id)
  await mkdir(dir, { mode: 0o700 })
  let keep = false
  try {
    const pages = await unpack(zip, dir)
    const fileId = await transaction(db, async (tx) => {
      const result = await tx.query(
        `INSERT INTO files(id,sha256,format,bytes,pages) VALUES ($1,$2,'comic',$3,$4)
 ON CONFLICT(sha256) DO UPDATE SET sha256=excluded.sha256 RETURNING id`,
        [id, sha, zip.length, pages.length],
      )
      if (result.rows[0].id !== id) return result.rows[0].id as string
      await tx.query('INSERT INTO comics VALUES($1)', [id])
      for (const p of pages) {
        await tx.query('INSERT INTO comic_pages VALUES ($1,$2,$3,$4)', [id, p.number, p.width, p.height])
        await tx.query(
          'INSERT INTO fragments SELECT $1,$2,ordinality,bytes FROM unnest($3::int[]) WITH ORDINALITY AS t(bytes,ordinality)',
          [id, p.number, p.tiles.map((t) => t.bytes)],
        )
      }
      return id
    })
    keep = fileId === id
    return { fileId, pages: pages.length, duplicate: !keep, suggestions: {} }
  } finally {
    if (!keep) await rm(dir, { recursive: true, force: true })
  }
}
