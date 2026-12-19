import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { actor, event } from '../auth/access.ts'
import { Problem } from '../core/config.ts'
import { transaction } from '../core/database.ts'
import type { Services } from '../core/module.ts'
import { inspectPdf } from '../publishing/pdf.ts'
import { dashboard, editable, id, one, requireAccess } from './school.ts'
import type { Lesson } from './plans.ts'

export function privateFiles(app: FastifyInstance, { db, config }: Services) {
  app.post(
    '/cabinet/attachment',
    {
      bodyLimit: 10485760,
      config: { upload: 'application/pdf', rateLimit: { max: 12, timeWindow: 60000 } },
    },
    async (req) => {
      const { load, label } = z
        .object({ load: id, label: z.string().trim().min(1).max(150) })
        .parse(req.query)
      await transaction(db, (c) => editable(c, req.actor!, load))
      const dir = await mkdtemp(join(config.storage, 'school-'))
      try {
        const file = join(dir, 'check.pdf')
        await writeFile(file, req.body as Buffer, { mode: 0o600 })
        await inspectPdf(file, req.body as Buffer)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
      return transaction(db, async (c) => {
        const a = await actor(c, req.sessionDigest!, true)
        requireAccess(a)
        const l = await editable(c, a, load)
        if (l.archived) throw new Problem(409, 'План в архиве')
        const quota = await one(
          c,
          'SELECT coalesce(sum(octet_length(body)),0) AS bytes FROM school_files WHERE load=$1',
          [load],
        )
        if (Number(quota.bytes) + (req.body as Buffer).length > 200 * 1024 ** 2)
          throw new Problem(413, 'На один план доступно 200 МБ')
        await event(c, a.id, 'Загрузка закрытого PDF')
        return one(
          c,
          'INSERT INTO school_files(load,label,body,author) VALUES($1,$2,$3,$4) RETURNING id,label',
          [load, label, req.body, a.id],
        )
      })
    },
  )
  app.get('/cabinet/attachment/:key', async (req, res) => {
    const { key } = z.object({ key: z.uuid() }).parse(req.params)
    const result = await transaction(db, async (c) => {
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
      const a = await actor(c, req.sessionDigest!)
      requireAccess(a)
      const { load } = await one(c, 'SELECT load FROM school_files WHERE id=$1', [key])
      const { teacher, current } = await dashboard(c, a, load)
      requireAccess(teacher || current!.lessons.some((x: Lesson) => x.files?.includes(key)))
      return one(c, 'SELECT body FROM school_files WHERE id=$1', [key])
    })
    return res
      .header('Content-Disposition', 'attachment; filename="lesson.pdf"')
      .header('Content-Security-Policy', "sandbox; default-src 'none'")
      .type('application/pdf')
      .send(result.body)
  })
  app.post('/cabinet/revoke-file', async (req) => {
    const { key, load } = z.object({ key: z.uuid(), load: id }).parse(req.body)
    return transaction(db, async (c) => {
      const a = await actor(c, req.sessionDigest!, true)
      requireAccess(a)
      await editable(c, a, load)
      await one(c, 'DELETE FROM school_files WHERE id=$1 AND load=$2 RETURNING id', [key, load])
      await event(c, a.id, 'Удаление закрытого PDF')
      return { ok: true }
    })
  })
}
