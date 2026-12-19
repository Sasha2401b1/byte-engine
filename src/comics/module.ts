import type { FastifyInstance } from 'fastify'
import { join } from 'node:path'
import { createReadStream } from 'node:fs'
import { z } from 'zod'
import type { Module, Services } from '../core/module.ts'
import { Problem } from '../core/config.ts'
import { idSchema } from '../publishing/model.ts'
import { importComic } from './importer.ts'
import { ZIP_LIMIT } from './archive.ts'

export class Comics implements Module {
  async register(app: FastifyInstance, { db, config, views }: Services) {
    app.addContentTypeParser(
      'application/zip',
      { parseAs: 'buffer', bodyLimit: ZIP_LIMIT },
      (_, body, done) => done(null, body),
    )
    let busy = false
    app.post(
      config.base + '/comics',
      { bodyLimit: ZIP_LIMIT, config: { upload: 'application/zip' } },
      async (req) => {
        if (!Buffer.isBuffer(req.body)) throw new Problem(415, 'Выберите ZIP')
        if (busy) throw new Problem(429, 'Дождитесь окончания импорта')
        busy = true
        try {
          return await importComic(db, config.storage, req.body)
        } finally {
          busy = false
        }
      },
    )
    for (const preview of [true, false]) {
      const prefix = preview ? config.base + '/comics/' : '/comics-reader/'
      app.get<{ Params: { id: string } }>(prefix + ':id', async (req, reply) => {
        const id = preview ? z.uuid().parse(req.params.id) : idSchema.parse(req.params.id)
        const result = preview
          ? await db.query("SELECT file_id, 'Предпросмотр' AS title FROM comics WHERE file_id=$1", [id])
          : await db.query(
              "SELECT coalesce(i.reader,m.file_id) file_id,title,kind FROM materials m LEFT JOIN imports i ON i.material_id=m.id AND i.original=m.file_id WHERE m.id=$1 AND status='published' AND (kind='c' OR i.reader IS NOT NULL)",
              [id],
            )
        if (!result.rowCount) throw new Problem(404, 'Комикс не найден')
        const series = await db.query(
          "SELECT path FROM resources WHERE owner_id=$1 AND path LIKE '%/index.html'",
          [result.rows[0].file_id],
        )
        if (series.rowCount)
          return reply.redirect((preview ? config.base + '/preview/' : '/') + series.rows[0].path)
        if (!preview) req.metric = { kind: result.rows[0].kind === 'c' ? 'comic' : 'pdf', id }
        const pages = await db.query(
          'SELECT p.number,p.width,p.height,r.transcript FROM comic_pages p LEFT JOIN reading_pages r ON r.material_id=$2 AND r.number=p.number WHERE comic_id=$1 ORDER BY p.number',
          [result.rows[0].file_id, preview ? null : id],
        )
        return reply
          .type('text/html')
          .header('Cache-Control', 'no-store')
          .send(
            await views.render('comic', {
              id,
              title: result.rows[0].title,
              lesson: !preview && result.rows[0].kind !== 'c',
              pages: pages.rows,
              preview,
              prefix: prefix + id,
            }),
          )
      })
      app.get<{ Params: { id: string; page: string; position: string } }>(
        prefix + ':id/:page/:position.webp',
        async (req, reply) => {
          const { page, position } = z
            .object({
              page: z.coerce.number().int().min(1).max(64),
              position: z.coerce.number().int().min(1).max(12),
            })
            .parse(req.params)
          const id = preview ? z.uuid().parse(req.params.id) : idSchema.parse(req.params.id)
          const result = await db.query(
            `SELECT comic_id FROM fragments WHERE page=$2 AND position=$3 AND ${preview ? 'comic_id=$1' : "comic_id=(SELECT coalesce(i.reader,m.file_id) FROM materials m LEFT JOIN imports i ON i.material_id=m.id AND i.original=m.file_id WHERE m.id=$1 AND status='published' AND (kind='c' OR i.reader IS NOT NULL))"}`,
            [id, page, position],
          )
          if (!result.rowCount) throw new Problem(404, 'Фрагмент не найден')
          return reply
            .header('Cache-Control', 'private, no-store')
            .type('image/webp')
            .send(
              createReadStream(
                join(config.storage, result.rows[0].comic_id, page + '-' + position + '.webp'),
              ),
            )
        },
      )
    }
  }
}
