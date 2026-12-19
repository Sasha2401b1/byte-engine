import type { FastifyInstance, FastifyReply } from 'fastify'
import { createReadStream, existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { Module, Services } from '../core/module.ts'
import { Problem } from '../core/config.ts'
import { Catalog } from './repository.ts'
import { Files } from './files.ts'
import { input, idSchema } from './model.ts'
import { PDF_LIMIT } from './pdf.ts'

export class Publishing implements Module {
  async register(app: FastifyInstance, { db, config, views }: Services) {
    const catalog = new Catalog(db)
    const storage = new Files(db, config.storage)
    app.addContentTypeParser(
      'application/pdf',
      { parseAs: 'buffer', bodyLimit: PDF_LIMIT },
      (_, body, done) => done(null, body),
    )
    app.post('/admin/pdf', { bodyLimit: PDF_LIMIT }, (req) => {
      if (!Buffer.isBuffer(req.body)) throw new Problem(415, 'Выберите PDF')
      return storage.pdf(req.body)
    })
    app.get('/admin/materials', () => catalog.list(false))
    app.post('/admin/materials', (req) => catalog.save(input.parse(req.body)))
    app.put<{ Params: { id: string } }>('/admin/materials/:id', (req) =>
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
    app.get<{ Params: { id: string } }>('/admin/pdf/:id', async (req, reply) => {
      const id = z.uuid().parse(req.params.id)
      if (!(await db.query("SELECT 1 FROM files WHERE id=$1 AND format='pdf'", [id])).rowCount)
        throw new Problem(404, 'Файл не найден')
      return pdf(reply, id, 'preview')
    })
    const legacy = config.legacy
    let original = ''
    if (legacy) {
      const html = await readFile(join(legacy, 'index.html'), 'utf8')
      original = html.slice(html.indexOf('<article class="card '), html.lastIndexOf('</article>') + 10)
      if (!original.startsWith('<article')) throw Error('Неизвестный формат старого каталога')
    }
    for (const url of ['/', '/index.html'])
      app.get(url, async (_, reply) => {
        const cards = await catalog.list(true)
        return reply
          .type('text/html')
          .header('Cache-Control', 'no-store')
          .send(await views.render('catalog', { cards, original, legacy: !!legacy }))
      })
    app.get<{ Params: { id: string }; Querystring: { download?: string } }>(
      '/collection/:id.html',
      async (req, reply) => {
        const id = idSchema.parse(req.params.id)
        if (legacy && existsSync(join(legacy, 'collection', id + '.html')))
          return reply.sendFile('collection/' + id + '.html', legacy)
        const card = await catalog.published(id)
        if (card.kind === 'c')
          return reply.header('Cache-Control', 'no-store').redirect('/comics-reader/' + id)
        return pdf(reply, card.fileId, id, req.query.download === '1')
      },
    )
  }
}
