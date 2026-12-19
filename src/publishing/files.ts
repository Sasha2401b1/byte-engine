import { createHash, randomUUID } from 'node:crypto'
import { writeFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Pool } from 'pg'
import { inspectPdf } from './pdf.ts'

export class Files {
  db: Pool
  root: string
  constructor(db: Pool, root: string) {
    this.db = db
    this.root = root
  }
  async pdf(data: Buffer) {
    const sha = createHash('sha256').update(data).digest('hex')
    const id = randomUUID()
    const tmp = join(this.root, id + '.part')
    try {
      await writeFile(tmp, data, { flag: 'wx', mode: 0o600 })
      const { pages, suggestions } = await inspectPdf(tmp, data)
      await rename(tmp, join(this.root, id))
      const result = await this.db.query(
        `INSERT INTO files(id,sha256,format,bytes,pages) VALUES ($1,$2,'pdf',$3,$4)
 ON CONFLICT(sha256) DO UPDATE SET sha256=excluded.sha256 RETURNING id`,
        [id, sha, data.length, pages],
      )
      const fileId = result.rows[0].id
      if (id !== fileId) await rm(join(this.root, id))
      return { fileId, pages, suggestions, duplicate: id !== fileId }
    } finally {
      await rm(tmp, { force: true })
    }
  }
}
