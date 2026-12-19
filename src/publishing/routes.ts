import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { FastifyInstance } from 'fastify'
import type { Services } from '../core/module.ts'
import { Problem } from '../core/config.ts'

// Доступ только к ресурсам проверенного набора. Отзыв публикации закрывает и фрагменты.
export function migrated(app: FastifyInstance, { db, config }: Services) {
  app.get('/collection/catalog.json', async (_, reply) => {
    const result =
      await db.query(`SELECT m.id,m.title,m.description AS summary,m.kind,l.number AS "lessonNumber",l.grade,l.subject,
    (SELECT json_agg(json_build_object('caption',coalesce(nullif(a.label,''),'Скачать PDF'),'bytes',f.bytes,'sha256',f.sha256,'filename',m.id||'.pdf','path','attachment/'||m.id||'/'||a.position) ORDER BY a.position)
    FROM attachments a JOIN files f ON f.id=a.file_id WHERE a.material_id=m.id AND f.format='pdf') downloads
    FROM materials m JOIN lesson_materials lm ON lm.material_id=m.id AND lm.position=1 JOIN lessons l ON l.id=lm.lesson_id WHERE m.status='published' ORDER BY sort_index`)
    return reply.header('Cache-Control', 'no-store').send({ items: result.rows })
  })
  for (const url of [
    '/lessons/*',
    '/materials/*',
    '/comics/*',
    config.base + '/preview/comics/*',
    config.base + '/preview/assets/*',
    '/assets/videos.css',
    '/assets/kompas-vilka.jpg',
    '/assets/comics.js',
    '/assets/logos/byte-blue/web/header-dark.svg',
  ]) {
    app.get(url, async (req, reply) => {
      let path = req.url.split('?')[0].slice(1)
      const preview = path.startsWith(config.base.slice(1) + '/preview/')
      if (preview) path = path.slice((config.base.slice(1) + '/preview/').length)
      if (preview && path.startsWith('assets/')) return reply.redirect('/' + path)
      if (path.endsWith('/')) path += 'index.html'
      reply.header('Cache-Control', 'private, no-store')
      const entry = (
        await db.query(
          `SELECT m.id,m.file_id,i.original,i.reader FROM imports i JOIN materials m ON m.id=i.material_id WHERE i.entry=$1 AND m.status='published'`,
          [path],
        )
      ).rows[0]
      if (
        path.startsWith('lessons/') &&
        path.endsWith('.html') &&
        !['lessons/videos.html', 'lessons/license.html'].includes(path) &&
        !entry
      )
        throw new Problem(404, 'Урок недоступен')
      if (entry && entry.original !== entry.file_id)
        return reply.redirect('/collection/' + entry.id + '.html')
      const link = (
        await db.query(
          `SELECT f.*,s.material_id FROM source_links s JOIN attachments a USING(material_id,file_id) JOIN materials m ON m.id=s.material_id JOIN files f ON f.id=s.file_id WHERE path=$1 AND m.status='published' LIMIT 1`,
          [path],
        )
      ).rows[0]
      if (link) {
        const b = await readFile(join(config.storage, link.id))
        if (link.format === 'step') return reply.type('application/octet-stream').send(b)
        if (path.endsWith('.bin')) return reply.type('application/octet-stream').send(gzipSync(b))
        if (!preview) req.metric = { kind: 'pdf', id: link.material_id }
        return reply.type('application/pdf').send(b)
      }
      const r = (
        await db.query(
          `SELECT sha256,owner_id FROM resources WHERE path=$1 AND ($2 OR owner_id IS NULL OR EXISTS(SELECT FROM materials WHERE file_id=owner_id AND status='published'))`,
          [path, preview],
        )
      ).rows[0]
      if (!r) throw new Problem(404, 'Страница недоступна')
      const b = await readFile(join(config.storage, 'resources', r.sha256))
      if (createHash('sha256').update(b).digest('hex') !== r.sha256)
        throw new Problem(409, 'Ресурс повреждён')
      const mime: Record<string, string> = {
        '.html': 'text/html',
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.woff': 'font/woff',
        '.mp4': 'video/mp4',
        '.svg': 'image/svg+xml',
        '.jpg': 'image/jpeg',
        '.json': 'application/json',
      }
      if (path.endsWith('.html')) {
        if (!preview) {
          if (entry) req.metric = { kind: path.startsWith('comics/') ? 'comic' : 'page', id: entry.id }
          else if (r.owner_id && path.startsWith('comics/')) {
            const card = (
              await db.query(
                "SELECT id FROM materials WHERE file_id=$1 AND status='published' ORDER BY id LIMIT 1",
                [r.owner_id],
              )
            ).rows[0]
            if (card) req.metric = { kind: 'comic', id: card.id }
          } else req.metric = { kind: 'page', id: '' }
        }
        const hashes = Array.from(
          b.toString().matchAll(/<script>([\s\S]*?)<\/script>/g),
          (m) =>
            "'sha256-" +
            createHash('sha256').update(m[1].replaceAll('\r\n', '\n')).digest('base64') +
            "'",
        )
        reply.header(
          'Content-Security-Policy',
          reply.getHeader('Content-Security-Policy') + "; script-src 'self' " + hashes.join(' '),
        )
      }
      if (path.startsWith('lessons/') && path.endsWith('.html'))
        return reply
          .type('text/html')
          .send(
            b
              .toString()
              .replaceAll('https://raw.githubusercontent.com/Sasha2401b1/byte-znaniy/main/', '/'),
          )
      return reply.type(mime[extname(path)] ?? 'application/octet-stream').send(b)
    })
  }
}
