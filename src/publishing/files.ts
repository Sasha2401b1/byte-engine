import { Problem } from '../core/config.ts'
import { createHash, randomUUID } from 'node:crypto'
import { writeFile, rename, rm, stat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Pool, PoolClient } from 'pg'
import { inspectPdf } from './pdf.ts'

export class Files {
  db: Pool
  root: string
  constructor(db: Pool, root: string) {
    this.db = db
    this.root = root
  }
  async verify(
    id: string,
    file: { format: string; sha256: string; pages: number },
    client: Pool | PoolClient = this.db,
  ) {
    try {
      if (file.format !== 'comic') {
        const data = await readFile(join(this.root, id))
        if (createHash('sha256').update(data).digest('hex') !== file.sha256) throw Error()
      } else {
        const resources = await client.query('SELECT sha256 FROM resources WHERE owner_id=$1', [id])
        if (resources.rowCount) {
          for (const r of resources.rows)
            if (
              createHash('sha256')
                .update(await readFile(join(this.root, 'resources', r.sha256)))
                .digest('hex') !== r.sha256
            )
              throw Error()
          return
        }
        for (let page = 1; page <= file.pages; page++) {
          for (let index = 1; index <= 12; index++) {
            const item = await stat(join(this.root, id, page + '-' + index + '.webp'))
            if (!item.isFile() || !item.size) throw Error()
          }
        }
      }
    } catch {
      throw new Problem(409, 'Файл недоступен или повреждён. Публикация отменена')
    }
  }
  async pdf(data: Buffer, step = false) {
    const sha = createHash('sha256').update(data).digest('hex')
    const id = randomUUID()
    const tmp = join(this.root, id + '.part')
    let keep = false
    try {
      await writeFile(tmp, data, { flag: 'wx', mode: 0o600 })
      const { pages, suggestions } = step ? { pages: 1, suggestions: {} } : await inspectPdf(tmp, data)
      await rename(tmp, join(this.root, id))
      const result = await this.db.query(
        `INSERT INTO files(id,sha256,format,bytes,pages) VALUES ($1,$2,$5,$3,$4)
 ON CONFLICT(sha256) DO UPDATE SET sha256=excluded.sha256 RETURNING id`,
        [id, sha, data.length, pages, step ? 'step' : 'pdf'],
      )
      const fileId = result.rows[0].id
      keep = fileId === id
      return { fileId, pages, suggestions, duplicate: id !== fileId }
    } finally {
      await rm(tmp, { force: true })
      if (!keep) await rm(join(this.root, id), { force: true })
    }
  }
}
