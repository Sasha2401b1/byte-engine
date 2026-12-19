import { createHash } from 'node:crypto'
import { readFile, realpath, stat, readdir } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { z } from 'zod'
import { idSchema } from '../src/publishing/model.ts'
import sharp from 'sharp'

export const hash = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
const link = z
  .object({
    path: z.string(),
    caption: z.string(),
    bytes: z
      .number()
      .int()
      .positive()
      .max(128 * 1024 ** 2),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    pages: z.number().int().positive().optional(),
  })
  .passthrough()
const card = z
  .object({
    id: idSchema,
    title: z.string().min(1).max(200),
    summary: z.string().max(1000).optional(),
    grade: z.number().int().min(5).max(11),
    subject: z.enum(['it', 'tech', 'project']),
    kind: z.enum(['n', 's', 'p', 'b', 'c']),
    lessonNumber: z.string().regex(/^\d{1,4}(–\d{1,4})?$/),
    lessonDate: z.iso.date().optional(),
    classLabel: z.string().optional(),
    entry: z.string().regex(/^(collection|lessons|comics)\/[\w/-]+\.html$/),
    pages: z.number().int().min(1).max(64).default(1),
    format: z.string(),
    assets: z.array(z.string()),
    downloads: z.array(link).optional(),
    attachments: z.array(link).optional(),
    dimensions: z.array(z.tuple([z.number().positive(), z.number().positive()])).optional(),
  })
  .passthrough()
export const schema = z.object({
  schemaVersion: z.literal(1),
  subjects: z.record(z.string(), z.string()),
  kinds: z.record(z.string(), z.string()),
  items: z.array(card.extend({ variants: z.array(card).optional() })),
})
export type Item = z.infer<typeof card>
export class Source {
  root: string
  used = new Set<string>()
  constructor(root: string) {
    this.root = root
  }
  async get(path: string) {
    const target = await realpath(join(this.root, path))
    if (!target.startsWith(this.root + sep) || (await stat(target)).size > 128 * 1024 ** 2)
      throw Error(path)
    this.used.add(path)
    return readFile(target)
  }
  async paths(dir = ''): Promise<string[]> {
    const paths: string[] = []
    for (const e of await readdir(join(this.root, dir), { withFileTypes: true })) {
      if (e.name === '.git') continue
      const path = dir + e.name
      if (e.isDirectory()) paths.push(...(await this.paths(path + '/')))
      else paths.push(path)
    }
    return paths.sort()
  }
  async *tiles(c: Item) {
    const paths = c.assets.filter((p) => p.endsWith('.js'))
    if (paths.length !== Math.ceil(c.pages / 4) * 2 || c.dimensions?.length !== c.pages)
      throw Error(c.id)
    for (let g = 0; g < paths.length / 2; g++) {
      const parts = await Promise.all(
        [0, 1].map(async (i) => {
          const path = paths[g * 2 + i],
            s = (await this.get(path)).toString().trim()
          const prefix = 'BZ.tiles(' + g + ',' + i + ','
          if (!s.startsWith(prefix) || !s.endsWith(');')) throw Error('Формат ' + path)
          return z
            .array(z.array(z.string().base64()).length(6))
            .max(4)
            .parse(JSON.parse(s.slice(prefix.length, -2)))
        }),
      )
      for (let j = 0; j < 4 && g * 4 + j < c.pages; j++) {
        const page = g * 4 + j + 1
        for (let k = 0; k < 12; k++) {
          const b = Buffer.from(parts[(k + Math.floor(k / 4)) % 2][j][Math.floor(k / 2)], 'base64')
          const m = await sharp(b, { limitInputPixels: 4000000 }).metadata()
          if (m.format !== 'webp' || (m.pages && m.pages > 1)) throw Error(c.id)
          yield { page, position: k + 1, b }
        }
      }
    }
  }
}
