import { assessment } from '../assessment/module.ts'
import { privateFiles } from './private.ts'
import { printPlan } from './print.ts'
import { readFile } from 'node:fs/promises'
import type { FastifyInstance } from 'fastify'
import ejs from 'ejs'
import { z } from 'zod'
import type { Module, Services } from '../core/module.ts'
import { transaction } from '../core/database.ts'
import { Problem } from '../core/config.ts'
import { actor, event, owner, revoke } from '../auth/access.ts'
import { matches, hash } from '../auth/password.ts'
import { verify } from '../users/factor.ts'
import { idSchema } from '../publishing/model.ts'
import { dashboard, structure, editable, requireAccess, id, one } from './school.ts'
import { change } from './plans.ts'
import { readTables, csv, xlsx } from './files.ts'
import { importPlan } from './import.ts'

export class Education implements Module {
  async register(app: FastifyInstance, services: Services) {
    const { db, config } = services
    privateFiles(app, services)
    assessment(app, services)
    app.get('/cabinet/identity', async (req) => ({ account: req.actor!.id, csrf: req.pageCsrf }))
    for (const [url, file] of [
      ['', 'offline.html'],
      ['worker.js', 'worker.js'],
      ['local.js', 'local.js'],
    ]) {
      app.get('/cabinet/offline/' + url, async (_, res) =>
        res.type(url ? 'text/javascript' : 'text/html').send(await readFile('themes/education/' + file)),
      )
    }
    app.get('/login/style.css', async (_, res) =>
      res.type('text/css').send(await readFile('themes/admin/public/panel.css')),
    )
    app.get('/login/school.js', async (_, res) =>
      res.type('text/javascript').send(await readFile('themes/education/school.js')),
    )
    app.get('/cabinet', async (req, res) => {
      const { load } = z.object({ load: id.optional() }).parse(req.query)
      const data = await transaction(db, async (c) => {
        await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
        const a = await actor(c, req.sessionDigest!)
        requireAccess(a)
        return dashboard(c, a, load)
      })
      return res.type('text/html').send(
        await ejs.renderFile('themes/education/cabinet.ejs', {
          ...data,
          csrf: req.pageCsrf,
          account: req.actor!.id,
          base: owner(req.actor) ? config.base : '',
        }),
      )
    })
    app.post(
      '/cabinet/print',
      { config: { rateLimit: { max: 10, timeWindow: 60000 } } },
      async (req, res) => {
        const result = await printPlan(db, req.actor!, req.body)
        if (typeof result === 'string') return res.type('text/html').send(result)
        return res
          .header('Content-Disposition', 'attachment; filename="ktp.pdf"')
          .type('application/pdf')
          .send(result)
      },
    )
    app.get('/cabinet/export', async (req, res) => {
      const { load, format } = z.object({ load: id, format: z.enum(['csv', 'xlsx']) }).parse(req.query)
      const l = await transaction(db, (c) => editable(c, req.actor!, load, false))
      res.header('Content-Disposition', 'attachment; filename="ktp-' + load + '.' + format + '"')
      return format === 'xlsx'
        ? res
            .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            .send(await xlsx(l.lessons))
        : res.type('text/csv; charset=utf-8').send(csv(l.lessons))
    })
    app.get('/cabinet/search', async (req) => {
      const { load, q, number } = z
        .object({ load: id, q: z.string().max(500), number: id })
        .parse(req.query)
      return transaction(db, async (c) => {
        const l = await editable(c, req.actor!, load, false)
        return (
          await c.query(
            `SELECT m.id,m.title,k.name kind, max((l.subject=$1)::int+(l.grade=$2)::int+coalesce((l.number=$3)::int,0)) score
 FROM materials m JOIN lesson_materials lm ON lm.material_id=m.id JOIN lessons l ON l.id=lm.lesson_id JOIN material_types k ON k.id=m.kind
 WHERE m.status='published' AND m.site_id=1 AND (strpos(lower(m.title||' '||k.name),lower($4))>0 OR (l.subject=$1 AND l.grade=$2 AND l.number=$3))
 GROUP BY m.id,k.name ORDER BY (strpos(lower(m.title),lower($4))>0) DESC,score DESC,m.title LIMIT 40`,
            [l.subject, l.grade, number, q],
          )
        ).rows
      })
    })
    app.post(
      '/cabinet/file',
      {
        bodyLimit: 2097152,
        config: { upload: 'application/octet-stream', rateLimit: { max: 15, timeWindow: 60000 } },
      },
      async (req) => {
        const { load, ext } = z
          .object({ load: id, ext: z.enum(['csv', 'docx', 'xlsx']) })
          .parse(req.query)
        await transaction(db, (c) => editable(c, req.actor!, load))
        try {
          const metadata = { epoch1904: false }
          return { tables: await readTables(req.body as Buffer, ext, metadata), ...metadata }
        } catch {
          throw new Problem(
            400,
            'Не удалось прочитать таблицу. Проверьте формат, размеры, отсутствие макросов и формул',
          )
        }
      },
    )
    app.post(
      '/cabinet/:action',
      { bodyLimit: 4194304, config: { rateLimit: { max: 60, timeWindow: 60000 } } },
      async (req) => {
        const action = z
          .object({ action: z.enum(['structure', 'plan', 'import', 'favorites', 'password']) })
          .parse(req.params).action
        try {
          return await transaction(db, async (c) => {
            const a = await actor(c, req.sessionDigest!, true)
            requireAccess(a)
            requireAccess(owner(a) || a.roles.some((r) => ['Teacher', 'Student'].includes(r)))
            if (action === 'favorites') {
              const d = z
                .object({ ids: z.array(idSchema).max(500), remove: z.boolean() })
                .parse(req.body)
              if (d.remove)
                await c.query('DELETE FROM school_favorites WHERE account=$1 AND material=ANY($2)', [
                  a.id,
                  d.ids,
                ])
              else
                await c.query(
                  "INSERT INTO school_favorites SELECT $1,id FROM materials WHERE status='published' AND id=ANY($2) ON CONFLICT DO NOTHING",
                  [a.id, d.ids],
                )
            } else if (action === 'password') {
              const d = z
                .object({
                  current: z.string().max(256),
                  password: z.string().min(12).max(256),
                  code: z.string().max(32),
                })
                .parse(req.body)
              const u = await one(c, 'SELECT * FROM accounts WHERE id=$1', [a.id])
              requireAccess((await matches(d.current, u.password_hash)) && (await verify(c, u, d.code)))
              await c.query('UPDATE accounts SET password_hash=$1 WHERE id=$2', [
                await hash(d.password),
                a.id,
              ])
              await revoke(c, a.id)
            } else if (action === 'structure') await structure(c, a, req.body)
            else if (action === 'import') return importPlan(c, a, req.body)
            else return change(c, a, req.body)
            await event(c, a.id, 'Кабинет · ' + action)
            return { ok: true }
          })
        } catch (e) {
          if (['23505', '23503', '23514', '22008'].includes((e as { code: string }).code))
            throw new Problem(409, 'Проверьте даты, связи и отсутствие дубликатов')
          throw e
        }
      },
    )
  }
}
