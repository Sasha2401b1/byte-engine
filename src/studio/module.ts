import { networkRoutes } from '../network/routes.ts'
import { driveRoutes } from './drive.ts'
import type { FastifyInstance } from 'fastify'
import type { Module, Services } from '../core/module.ts'
import { owner } from '../auth/access.ts'
import { Problem } from '../core/config.ts'
import { project, Storage, assets, sha } from './model.ts'
import { Queue, request } from './queue.ts'
import { render } from './render.ts'
import { z } from 'zod'
import { Catalog } from '../publishing/repository.ts'
import { Files } from '../publishing/files.ts'
import { input } from '../publishing/model.ts'
import { openaiRoutes } from './openai.ts'
import { generate, preview, prefs } from './provider.ts'
const rev = z.int().positive()
export class Studio implements Module {
  async register(app: FastifyInstance, { db, config, admin }: Services) {
    const prefix = config.base + '/studio',
      queue = new Queue(db, config.storage)
    const store = (id: number) => new Storage(db, config.storage, id)
    const catalog = new Catalog(db, new Files(db, config.storage))
    const id = (params: unknown) => z.object({ id: z.uuid() }).parse(params).id
    app.addHook('onReady', async () => queue.start())
    app.addHook('onClose', async () => queue.close())
    app.addHook('onRequest', async (req) => {
      if (req.routeOptions.url?.startsWith(prefix) && !owner(req.actor))
        throw new Problem(403, 'Только владелец')
    })
    app.get(prefix, async (req, reply) =>
      reply.type('text/html').send(await admin.render('studio', { csrf: req.studioCsrf! })),
    )
    networkRoutes(app, prefix, queue, async (csrf) => admin.render('network', { csrf }))
    driveRoutes(app, prefix, queue, store)
    queue.handlers.chat = queue.handlers.image = generate
    openaiRoutes(app, prefix, queue, async (csrf) => admin.render('openai', { csrf }))
    app.post(prefix + '/prefs', async (req) => {
      const settings = prefs
        .pick({ name: true, instructions: true, style: true, project: true, page: true, dialog: true })
        .parse(req.body)
      const result = await db.query(
        'INSERT INTO studio_preferences(owner_id,prefs) VALUES($1,$2) ON CONFLICT(owner_id) DO UPDATE SET prefs=studio_preferences.prefs || excluded.prefs RETURNING prefs',
        [req.actor!.id, settings],
      )
      return prefs.parse(result.rows[0].prefs)
    })
    app.post(prefix + '/context', async (req) => {
      const t = request.parse(req.body)
      const row = (
        await db.query('SELECT body FROM studio_projects WHERE id=$1 AND owner_id=$2 AND rev=$3', [
          t.project,
          req.actor!.id,
          t.rev,
        ])
      ).rows[0]
      if (!row) throw new Problem(409, 'Конфликт версий')
      return preview(store(req.actor!.id), project.parse(row.body), t)
    })
    app.get(
      prefix + '/expenses/:id',
      async (req) =>
        (
          await db.query(
            "SELECT sum((result->>'calculated')::numeric) FILTER(WHERE project=$2) AS billed_issue,sum((result->>'calculated')::numeric) FILTER(WHERE created>=date_trunc('month',now())) AS billed_month,coalesce(sum(reserved) FILTER(WHERE project=$2),0) issue,coalesce(sum(reserved) FILTER(WHERE created>=date_trunc('month',now())),0) AS month FROM studio_jobs WHERE owner_id=$1 AND status NOT IN ('failed','cancelled')",
            [req.actor!.id, id(req.params)],
          )
        ).rows[0],
    )
    app.get(prefix + '/list', async (req) => {
      const owner = req.actor!.id
      const projects = (
        await db.query(
          "SELECT id,rev,material,updated,body->>'name' name,body->>'scope' scope,body->>'series' series FROM studio_projects WHERE owner_id=$1 ORDER BY updated DESC",
          [owner],
        )
      ).rows
      const grades = (await db.query('SELECT id FROM grades ORDER BY id')).rows
      const subjects = (await db.query("SELECT * FROM subjects WHERE id IN ('it','tech','project')"))
        .rows
      const prefs = (
        await db.query('SELECT prefs,folder FROM studio_preferences WHERE owner_id=$1', [owner])
      ).rows[0]
      return {
        projects,
        grades,
        subjects,
        prefs: prefs?.prefs ?? {},
        folder: prefs?.folder,
        ai: !!process.env.OPENAI_API_KEY && prefs?.prefs.enabled === true,
        drive: !!process.env.GOOGLE_CLIENT_ID,
      }
    })
    app.get(prefix + '/project/:id', async (req) => {
      const args = [id(req.params), req.actor!.id]
      const row = (await db.query('SELECT * FROM studio_projects WHERE id=$1 AND owner_id=$2', args))
        .rows[0]
      if (!row) throw new Problem(404, 'Проект не найден')
      const versions = (
        await db.query('SELECT rev,saved FROM studio_versions WHERE project=$1 ORDER BY rev DESC', [
          row.id,
        ])
      ).rows
      return { ...row, versions }
    })
    app.get(prefix + '/version/:id/:rev', async (req) => {
      const v = z.object({ rev: z.coerce.number().int().positive() }).parse(req.params)
      const r = (
        await db.query(
          'SELECT v.body FROM studio_versions v JOIN studio_projects p ON p.id=v.project WHERE p.id=$1 AND p.owner_id=$2 AND v.rev=$3',
          [id(req.params), req.actor!.id, v.rev],
        )
      ).rows[0]
      if (!r) throw new Problem(404, 'Версия не найдена')
      return r.body
    })
    app.post(prefix + '/save', { bodyLimit: 4 * 1024 ** 2 }, async (req) => {
      const {
        id,
        rev: r,
        body,
      } = z.object({ id: z.uuid().optional(), rev: rev.optional(), body: project }).parse(req.body)
      const who = req.actor!.id,
        ids = assets(body)
      if (
        ids.length !==
        (
          await db.query(
            "SELECT sha FROM studio_files WHERE owner_id=$1 AND sha=ANY($2) AND mime='image/png'",
            [who, ids],
          )
        ).rowCount
      )
        throw new Problem(400, 'Недоступный рисунок')
      const result = id
        ? await db.query(
            'UPDATE studio_projects SET rev=rev+1,body=$3,updated=now() WHERE id=$1 AND owner_id=$2 AND rev=$4 RETURNING id,rev',
            [id, who, body, r],
          )
        : await db.query('INSERT INTO studio_projects(owner_id,body) VALUES($1,$2) RETURNING id,rev', [
            who,
            body,
          ])
      if (!result.rowCount) throw new Problem(409, 'Конфликт версий')
      if (id && body.scope !== 'general')
        await queue.autoSync(who, id, result.rows[0].rev).catch(() => {
          result.rows[0].syncError = true
        })
      return result.rows[0]
    })
    app.post(prefix + '/sync/:id', async (req) => {
      const sync = z.boolean().parse(req.body)
      const changed = await db.query(
        `UPDATE studio_projects SET sync=$3,sync_folder=CASE WHEN $3 THEN (SELECT folder FROM studio_preferences WHERE owner_id=$2) END WHERE id=$1 AND owner_id=$2 AND (NOT $3 OR (body->>'scope'<>'general' AND EXISTS(SELECT FROM studio_preferences WHERE owner_id=$2 AND folder IS NOT NULL)))`,
        [id(req.params), req.actor!.id, sync],
      )
      if (!changed.rowCount) throw new Problem(409, 'Выберите выпуск и закрытую папку')
      return { sync }
    })
    app.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: 12 * 1024 ** 2 },
      (_, b, done) => done(null, b),
    )
    app.post(
      prefix + '/image',
      { bodyLimit: 12 * 1024 ** 2, config: { upload: 'application/octet-stream' } },
      async (req) => ({ sha: await store(req.actor!.id).image(req.body as Buffer) }),
    )
    app.get(prefix + '/file/:sha', async (req, reply) => {
      const s = store(req.actor!.id),
        hash = z.object({ sha }).parse(req.params).sha
      const file = (
        await db.query('SELECT mime FROM studio_files WHERE owner_id=$1 AND sha=$2', [s.owner, hash])
      ).rows[0]
      if (!file) throw new Problem(404, 'Файл не найден')
      return reply.type(file.mime).send(await s.get(hash))
    })
    app.post(prefix + '/render', { bodyLimit: 200000 }, async (req, reply) => {
      const page = project.shape.pages.element.parse(req.body)
      return reply.type('image/png').send(await render(store(req.actor!.id), page))
    })
    app.post(prefix + '/batch', async (req) =>
      queue.batch(req.actor!.id, z.array(request).min(1).max(64).parse(req.body)),
    )
    app.post(prefix + '/jobs', async (req) => {
      const t = request.parse(req.body)
      if (t.kind === 'sync' || t.kind === 'restore') {
        const folder = (
          await db.query('SELECT folder FROM studio_preferences WHERE owner_id=$1', [req.actor!.id])
        ).rows[0]?.folder
        if (!folder || folder !== t.folder) throw new Problem(409, 'Проверьте выбранную папку')
      }
      return queue.enqueue(req.actor!.id, t)
    })
    app.get(
      prefix + '/jobs/:id',
      async (req) =>
        (
          await db.query(
            "SELECT id,kind,status,rev,result,error,reserved,updated,payload->'review' review,payload->>'page' page,payload->>'dialog' dialog FROM studio_jobs WHERE project=$1 AND owner_id=$2 ORDER BY created DESC LIMIT 150",
            [id(req.params), req.actor!.id],
          )
        ).rows,
    )
    app.post(prefix + '/review/:id', async (req) => {
      const { index, decision } = z
        .object({ index: z.int().min(0).max(7), decision: z.enum(['exception', 'keep', 'open']) })
        .parse(req.body)
      const path = ['review', 'findings', String(index)]
      const changed = await db.query(
        `UPDATE studio_jobs SET result=jsonb_set(result,$3::text[],to_jsonb($4::text))
        WHERE owner_id=$1 AND id=$2 AND status='done' AND payload->>'review'='true' AND result #> $5::text[] IS NOT NULL`,
        [req.actor!.id, id(req.params), [...path, 'decision'], decision, path],
      )
      if (!changed.rowCount) throw new Problem(404, 'Замечание не найдено')
      return { decision }
    })
    app.post(prefix + '/stop/:id', async (req) => {
      const job = id(req.params)
      const result = await db.query(
        "UPDATE studio_jobs SET status=CASE WHEN status='running' AND kind IN ('chat','image') THEN 'unknown' ELSE 'cancelled' END WHERE id=$1 AND owner_id=$2 AND status IN ('queued','running','held')",
        [job, req.actor!.id],
      )
      if (result.rowCount && queue.current?.id === job) queue.current.control.abort()
      return { ok: true }
    })
    app.post(prefix + '/publish', async (req) => {
      const { job, revision } = z
        .object({ job: z.uuid(), revision: rev, confirm: z.literal(true) })
        .parse(req.body)
      const row = (
        await db.query(
          "SELECT p.*,j.result FROM studio_jobs j JOIN studio_projects p ON p.id=j.project AND j.rev=p.rev WHERE j.id=$1 AND j.owner_id=$2 AND j.status='done' AND j.kind='build' AND p.rev=$3",
          [job, req.actor!.id, revision],
        )
      ).rows[0]
      if (!row || row.published_rev === revision)
        throw new Problem(409, 'Проверьте сборку и текущую версию')
      const p = project.parse(row.body)
      const old = row.material
        ? (await catalog.list(false)).find((c) => c.id === row.material)
        : undefined
      if (old?.trashed) throw new Problem(409, 'Сначала восстановите карточку')
      const data = input.strip().parse({
        title: p.name,
        description: p.topic.slice(0, 1000),
        subject: p.subject,
        grade: p.grade,
        kind: 'c',
        language: 'ru',
        ...old,
        attachments: undefined,
        lesson: old?.lesson ?? '',
        date: old?.date ?? '',
        fileId: row.result.fileId,
        status: 'published',
      })
      return catalog.save(data, row.material ?? undefined, async (tx, key) => {
        const changed = await tx.query(
          'UPDATE studio_projects SET material=$2,published_rev=rev WHERE id=$1 AND rev=$3 AND published_rev IS NOT DISTINCT FROM $4',
          [row.id, key, revision, row.published_rev],
        )
        if (!changed.rowCount) throw new Problem(409, 'Версия изменилась')
      })
    })
  }
}
