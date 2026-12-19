import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { FastifyInstance } from 'fastify'
import serve from '@fastify/static'
import { z } from 'zod'
import { Problem } from '../core/config.ts'

// Временный мост к доверенной копии сайта 1.2.2. Запись и импорт здесь отсутствуют.
export async function registerLegacy(app: FastifyInstance, root: string) {
  const html = await readFile(join(root, 'index.html'), 'utf8')
  const original = html.slice(html.indexOf('<article class="card '), html.lastIndexOf('</article>') + 10)
  if (!original.startsWith('<article')) throw Error('Неизвестный формат старого каталога')
  const link = z.object({ path: z.string(), sha256: z.string().regex(/^[0-9a-f]{64}$/) })
  const item = z.object({
    kind: z.string(),
    downloads: z.array(link).optional(),
    attachments: z.array(link).optional(),
  })
  const groups = z
    .array(item.extend({ variants: z.array(item).optional() }))
    .parse(JSON.parse(await readFile(join(root, 'collection/catalog.json'), 'utf8')).items)
  const allowed = new Set<string>()
  const bin = new Set<string>()
  for (const group of groups) {
    for (const card of [group, ...(group.variants ?? [])]) {
      if (card.kind === 'c') continue
      for (const file of [...(card.downloads ?? []), ...(card.attachments ?? [])]) {
        if (/^materials\/[a-zA-Z0-9_.-]+\.pdf$/.test(file.path)) allowed.add(file.path)
        bin.add(file.sha256.slice(0, 20) + '.bin')
      }
    }
  }
  app.get<{ Params: { name: string } }>('/materials/:name', async (req, reply) => {
    const path = 'materials/' + req.params.name
    if (!allowed.has(path)) throw new Problem(404, 'Нет файла в каталоге')
    return reply.sendFile(path, root)
  })
  for (const name of [
    'videos.css',
    'kompas-vilka.jpg',
    'comics.js',
    'logos/byte-blue/web/header-dark.svg',
  ])
    app.get('/assets/' + name, (_, reply) => reply.sendFile('assets/' + name, root))
  // Только у этой читалки встроенные скрипты. Не ослабляем политику всей панели.
  const white = 'comics/white-v5/index.html'
  if (existsSync(join(root, white))) {
    const page = await readFile(join(root, white), 'utf8')
    const hashes = Array.from(
      page.matchAll(/<script>([\s\S]*?)<\/script>/g),
      (m) =>
        "'sha256-" + createHash('sha256').update(m[1].replaceAll('\r\n', '\n')).digest('base64') + "'",
    )
    for (const path of ['/' + white, '/comics/white-v5/'])
      app.get(path, (_, reply) => {
        const policy = reply.getHeader('Content-Security-Policy')
        return reply
          .header('Content-Security-Policy', policy + "; script-src 'self' " + hashes.join(' '))
          .type('text/html')
          .send(page)
      })
  }
  for (const dir of ['collection', 'lessons', 'media', 'comics']) {
    await app.register(serve, {
      root: resolve(root, dir),
      prefix: '/' + dir + '/',
      decorateReply: false,
      allowedPath: (path) => {
        if (dir === 'lessons' && path.endsWith('.bin')) return bin.has(path.replace(/^\/?files\//, ''))
        return /\.(?:html|css|js|json|svg|jpe?g|png|webp|woff2?|bin|mp4|webm|vtt|ico)$/i.test(path)
      },
    })
  }
  return original
}
