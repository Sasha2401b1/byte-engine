import type { FastifyInstance, FastifyReply } from 'fastify'
import { createReadStream, existsSync } from 'node:fs'
import { migrated } from './routes.ts'
import { registerLegacy } from './legacy.ts'
import { join } from 'node:path'
import { z } from 'zod'
import type { Module, Services } from '../core/module.ts'
import { Problem } from '../core/config.ts'
import { Catalog } from './repository.ts'
import { Files } from './files.ts'
import { input, idSchema } from './model.ts'
import { PDF_LIMIT } from './pdf.ts'

export class Publishing implements Module {
  async register(app: FastifyInstance, { db, config, views, admin }: Services) {
    const storage = new Files(db, config.storage)
    const catalog = new Catalog(db, storage)
    app.addContentTypeParser(
      'application/pdf',
      { parseAs: 'buffer', bodyLimit: PDF_LIMIT },
      (_, body, done) => done(null, body),
    )
    app.post(
      config.base + '/pdf',
      { bodyLimit: PDF_LIMIT, config: { upload: 'application/pdf' } },
      (req) => {
        if (!Buffer.isBuffer(req.body)) throw new Problem(415, 'Выберите PDF')
        return storage.pdf(req.body)
      },
    )
    app.addContentTypeParser(
      'application/step',
      { parseAs: 'buffer', bodyLimit: PDF_LIMIT },
      (_, b, done) => done(null, b),
    )
    app.post(
      config.base + '/step',
      { bodyLimit: PDF_LIMIT, config: { upload: 'application/step' } },
      (req) => {
        if (
          !Buffer.isBuffer(req.body) ||
          !req.body.toString('ascii', 0, 32).startsWith('ISO-10303-21;') ||
          !req.body.subarray(-256).toString().trimEnd().endsWith('END-ISO-10303-21;')
        )
          throw new Problem(400, 'Ожидается STEP')
        return storage.pdf(req.body, true)
      },
    )
    app.get(config.base + '/materials', () => catalog.list(false))
    app.post(config.base + '/materials', (req) => catalog.save(input.parse(req.body)))
    app.put<{ Params: { id: string } }>(config.base + '/materials/:id', (req) =>
      catalog.save(input.parse(req.body), idSchema.parse(req.params.id)),
    )
    const pdf = (reply: FastifyReply, fileId: string, name: string, download = false) => {
      reply
        .header('Cache-Control', 'private, no-store')
        .header(
          'Content-Disposition',
          (download ? 'attachment' : 'inline') + '; filename="' + name + '.pdf"',
        )
      return reply.type('application/pdf').send(createReadStream(join(config.storage, fileId)))
    }
    app.get<{ Params: { id: string } }>(config.base + '/pdf/:id', async (req, reply) => {
      const id = z.uuid().parse(req.params.id)
      if (!(await db.query("SELECT 1 FROM files WHERE id=$1 AND format='pdf'", [id])).rowCount)
        throw new Problem(404, 'Файл не найден')
      return pdf(reply, id, 'preview')
    })
    app.get<{ Params: { id: string; n: string } }>('/attachment/:id/:n', async (req, reply) => {
      const card = await catalog.published(idSchema.parse(req.params.id))
      const f = (
        await db.query(
          'SELECT a.file_id,f.format FROM attachments a JOIN files f ON f.id=a.file_id WHERE material_id=$1 AND position=$2',
          [card.id, z.coerce.number().int().positive().max(64).parse(req.params.n)],
        )
      ).rows[0]
      if (!f || f.format === 'comic') throw new Problem(404, 'Нет вложения')
      if (f.format === 'pdf') return pdf(reply, f.file_id, card.id, true)
      return reply
        .header('Cache-Control', 'private, no-store')
        .header('Content-Disposition', 'attachment; filename="' + card.id + '.step"')
        .type('application/octet-stream')
        .send(createReadStream(join(config.storage, f.file_id)))
    })
    app.post<{ Params: { id: string } }>(config.base + '/previous/:id', async (req) => {
      const id = idSchema.parse(req.params.id)
      const { revision } = z.object({ revision: z.number().int().positive() }).parse(req.body)
      const snapshot = (
        await db.query('SELECT snapshot FROM history WHERE material_id=$1 AND revision=$2', [
          id,
          revision - 1,
        ])
      ).rows[0]?.snapshot
      if (!snapshot) throw new Problem(404, 'Нет предыдущей версии')
      return catalog.save(
        input.strip().parse({
          ...snapshot,
          revision,
          date: snapshot.date ?? '',
          lesson: snapshot.lesson ?? '',
          status: 'draft',
          trashed: false,
        }),
        id,
      )
    })
    const legacy =
      config.legacy && !(await db.query('SELECT 1 FROM imports LIMIT 1')).rowCount
        ? config.legacy
        : undefined
    if (!legacy) migrated(app, { db, config, views, admin })
    const original = legacy ? await registerLegacy(app, legacy) : ''
    async function renderCatalog() {
      const all = await catalog.list(true, !!legacy)
      const cards = all
        .filter((c) => !c.parent || !all.some((p) => p.id === c.parent))
        .map((c) => ({ ...c, variants: all.filter((v) => v.parent === c.id) }))
      return views.render('catalog', {
        cards,
        education: config.education,
        original,
        legacy: !!legacy || all.some((c) => c.id === 'white-v5'),
      })
    }
    // В памяти только одна публичная страница. Версии сверяются с БД на каждый запрос.
    let cache: { key: string; page: Promise<string> } | undefined
    for (const url of ['/', '/index.html'])
      app.get(url, async (_, reply) => {
        const key = (
          await db.query(
            "SELECT coalesce(string_agg(id||':'||revision,',' ORDER BY id),'') AS key FROM materials WHERE status='published'",
          )
        ).rows[0].key
        if (!cache || cache.key !== key) {
          const page = renderCatalog()
          cache = { key, page }
          page.catch(() => {
            if (cache?.page === page) cache = undefined
          })
        }
        return reply
          .type('text/html')
          .header('Cache-Control', 'no-store')
          .send(await cache.page)
      })
    app.get<{ Params: { id: string }; Querystring: { download?: string } }>(
      '/collection/:id.html',
      async (req, reply) => {
        const id = idSchema.parse(req.params.id)
        if (legacy && existsSync(join(legacy, 'collection', id + '.html')))
          return reply.sendFile('collection/' + id + '.html', legacy)
        const card = await catalog.published(id)
        if (req.query.download !== '1') {
          const r = (
            await db.query(
              "SELECT entry,reader FROM imports WHERE material_id=$1 AND original=$2 AND (reader IS NOT NULL OR entry LIKE 'lessons/%')",
              [id, card.fileId],
            )
          ).rows[0]
          if (r)
            return reply.redirect(
              !r.entry.startsWith('collection/') ? '/' + r.entry : '/comics-reader/' + id,
            )
        }
        if (card.kind === 'c')
          return reply.header('Cache-Control', 'no-store').redirect('/comics-reader/' + id)
        return pdf(reply, card.fileId, id, req.query.download === '1')
      },
    )
  }
}
