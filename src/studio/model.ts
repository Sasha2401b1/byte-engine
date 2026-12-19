import { z } from 'zod'
import { createHash } from 'node:crypto'
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Pool } from 'pg'
import { Problem } from '../core/config.ts'
import sharp from 'sharp'

export const sha = z.string().regex(/^[0-9a-f]{64}$/)
const key = z.uuid()
const text = z.string().max(12000)
const name = z.string().trim().min(1).max(200)
const optional = sha.or(z.literal('')).default('')
const point = z.number().int().min(-1200).max(2400)
export const layer = z.object({
  type: z.enum(['text', 'bubble', 'frame', 'tail', 'picture', 'caption']),
  x: point,
  y: point,
  w: z.int().min(1).max(1200),
  h: z.int().min(1).max(1200),
  size: z.int().min(8).max(144).default(32),
  font: z.enum(['DejaVu Sans', 'DejaVu Serif', 'DejaVu Sans Mono']).default('DejaVu Sans'),
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .default('#10244a'),
  text: z.string().max(1200).default(''),
  image: optional,
})
const page = z.object({
  id: key,
  art: optional,
  mask: optional,
  script: text.default(''),
  layers: z.array(layer).max(60).default([]),
  approved: z.boolean().default(false),
  model: z.string().max(100).default(''),
  sources: z.array(sha).max(12).default([]),
})
const ref = z.object({
  id: key,
  name,
  type: name,
  details: text,
  images: z.array(sha).min(1).max(8),
  version: z.int().positive(),
  approved: z.boolean(),
})
const fact = z.object({
  id: key,
  text,
  scope: z.enum(['series', 'story', 'issue', 'page']),
  page: key.optional(),
  from: z.int().positive(),
  active: z.boolean(),
  secret: z.boolean(),
  source: z.string().max(250),
  author: z.literal('Owner').default('Owner'),
  version: z.int().positive().default(1),
  at: z.iso.datetime(),
  refs: z.array(key).default([]),
})
const message = z.object({
  id: key,
  role: z.enum(['user', 'assistant']),
  text: z.string().max(50000),
  images: z.array(sha).max(12).default([]),
  model: z.string().max(100).optional(),
  excluded: z.boolean().default(false),
})
const chat = z.object({
  id: key,
  name,
  page: key.optional(),
  model: z.string().max(100).default(''),
  summary: text.default(''),
  pinned: z.boolean().default(false),
  archived: z.boolean().default(false),
  messages: z.array(message).max(2000).default([]),
})
export const project = z
  .object({
    name,
    subject: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/),
    lesson: z.int().min(1).max(9999).optional(),
    grade: z.int().min(1).max(11),
    series: name,
    story: name,
    number: z.int().positive(),
    topic: text.default(''),
    scope: z.enum(['general', 'series', 'issue']).default('issue'),
    plan: text.default(''),
    script: text.default(''),
    scriptApproved: z.boolean().default(false),
    previous: text.default(''),
    unfinished: text.default(''),
    confirmed: z.boolean().default(false),
    pages: z.array(page).min(1).max(64),
    refs: z.array(ref).max(250).default([]),
    facts: z.array(fact).max(500).default([]),
    chats: z.array(chat).max(250).default([]),
  })
  .superRefine((p, ctx) => {
    for (const group of [p.pages, p.chats, p.facts, p.refs])
      if (new Set(group.map((x) => x.id)).size !== group.length)
        ctx.addIssue({ code: 'custom', message: 'Повтор идентификатора' })
  })
export type Project = z.infer<typeof project>
export type Page = Project['pages'][number]
export function assets(p: Project) {
  return [
    ...new Set(
      [
        ...p.pages.flatMap((a) => [a.art, a.mask, ...a.sources, ...a.layers.map((l) => l.image)]),
        ...p.refs.flatMap((r) => r.images),
        ...p.chats.flatMap((c) => c.messages.flatMap((m) => m.images)),
      ].filter(Boolean),
    ),
  ]
}
export function digest(data: Buffer | string) {
  return createHash('sha256').update(data).digest('hex')
}
export class Storage {
  db: Pool
  root: string
  owner: number
  constructor(db: Pool, root: string, owner: number) {
    this.db = db
    this.owner = owner
    this.root = join(root, 'studio', String(owner))
  }
  async put(data: Buffer, mime = 'image/png') {
    const id = digest(data)
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    const tmp = join(this.root, randomUUID() + '.part')
    await writeFile(tmp, data, { mode: 0o600, flag: 'wx' })
    await rename(tmp, join(this.root, id))
    await this.db.query(
      "INSERT INTO studio_files VALUES($1,$2,$3,$4) ON CONFLICT(owner_id,sha) DO UPDATE SET mime=excluded.mime WHERE excluded.mime='image/png'",
      [this.owner, id, mime, data.length],
    )
    return id
  }
  async get(id: string) {
    const b = await readFile(join(this.root, sha.parse(id)))
    if (digest(b) !== id) throw new Problem(409, 'Файл повреждён')
    return b
  }
  async image(data: Buffer) {
    if (data.length > 12 * 1024 ** 2) throw new Problem(413, 'До 12 МиБ')
    let png
    try {
      const s = sharp(data, { limitInputPixels: 16000000, failOn: 'warning' })
      const m = await s.metadata()
      if (!['png', 'jpeg', 'webp'].includes(m.format) || (m.pages && m.pages > 1)) throw Error()
      png = await s
        .rotate()
        .resize(2400, 2400, { fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer()
    } catch {
      throw new Problem(400, 'Выберите статичное изображение PNG, WebP или JPEG до 16 Мп')
    }
    const image = await this.put(png)
    if (!data.equals(png)) {
      const original = await this.put(data, 'application/octet-stream')
      await this.db.query('INSERT INTO studio_originals VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
        this.owner,
        image,
        original,
      ])
    }
    return image
  }
}
