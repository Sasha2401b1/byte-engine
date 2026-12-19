import { NetworkError } from '../network/client.ts'
import type { Pool, PoolClient } from 'pg'
import { transaction } from '../core/database.ts'
import { Problem } from '../core/config.ts'
import { Storage, project, type Project } from './model.ts'
import { assemble } from './render.ts'
import { z } from 'zod'
export const request = z.object({
  id: z.uuid(),
  project: z.uuid(),
  rev: z.int().positive(),
  kind: z.enum(['build', 'image', 'chat', 'sync', 'restore']),
  review: z.boolean().optional(),
  page: z.uuid().optional(),
  dialog: z.uuid().optional(),
  prompt: z.string().max(8000).default(''),
  model: z
    .string()
    .regex(/^[\w.:-]{1,100}$/)
    .optional(),
  references: z.array(z.uuid()).max(8).default([]),
  omit: z.array(z.uuid()).max(500).default([]),
  quality: z.enum(['low', 'medium', 'high']).default('medium'),
  size: z.enum(['1024x1024', '1536x1024', '1024x1536']).default('1536x1024'),
  reserve: z.number().min(0).max(10000).default(0),
  signature: z.string().length(64).optional(),
  folder: z
    .string()
    .regex(/^[\w-]{5,200}$/)
    .optional(),
  manifest: z
    .string()
    .regex(/^[\w-]+$/)
    .optional(),
})
export type Task = z.infer<typeof request>
export type Handler = (store: Storage, p: Project, t: Task, signal: AbortSignal) => Promise<object>
export class Queue {
  db: Pool
  root: string
  handlers: Partial<Record<Task['kind'], Handler>> = {}
  running = false
  stopped = false
  timer?: NodeJS.Timeout
  current?: { id: string; control: AbortController }
  constructor(db: Pool, root: string) {
    this.db = db
    this.root = root
    this.handlers.build = (s, p, _, signal) => assemble(s, root, p, signal)
  }
  async enqueue(owner: number, t: Task) {
    return transaction(this.db, (tx) => this.insert(tx, owner, t))
  }
  async batch(owner: number, tasks: Task[]) {
    const first = tasks[0]
    if (
      !first ||
      tasks.some(
        (t) =>
          t.project !== first.project ||
          t.rev !== first.rev ||
          t.kind !== 'image' ||
          !t.page ||
          !t.model ||
          !t.signature,
      ) ||
      new Set(tasks.map((t) => t.page)).size !== tasks.length
    )
      throw new Problem(400, 'Проверьте диапазон')
    return transaction(this.db, async (tx) => {
      const result = []
      for (const task of tasks) result.push(await this.insert(tx, owner, task, true))
      return result
    })
  }
  private async insert(tx: PoolClient, owner: number, t: Task, batch = false) {
    await tx.query('SELECT pg_advisory_xact_lock(9944,$1)', [owner])
    const existing = await tx.query('SELECT id FROM studio_jobs WHERE id=$1 AND owner_id=$2', [
      t.id,
      owner,
    ])
    if (existing.rowCount) return existing.rows[0]
    const row = (
      await tx.query(
        'SELECT body FROM studio_projects WHERE id=$1 AND owner_id=$2 AND rev=$3 FOR UPDATE',
        [t.project, owner, t.rev],
      )
    ).rows[0]
    if (!row) throw new Problem(409, 'Проект изменён')
    if (
      batch &&
      (!row.body.scriptApproved ||
        !row.body.script.trim() ||
        !row.body.pages.some((page: { id: string }) => page.id === t.page))
    )
      throw new Problem(409, 'Утвердите сценарий и проверьте страницы')
    if (t.review && (t.kind !== 'chat' || t.dialog || t.page))
      throw new Problem(400, 'Проверка выполняется отдельно от диалога')
    if (!this.handlers[t.kind]) throw new Problem(503, 'Сервис не подключён')
    if (
      t.kind === 'build' &&
      (!row.body.pages.length || row.body.pages.some((x: { approved: boolean }) => !x.approved))
    )
      throw new Problem(409, 'Сначала утвердите все страницы')
    const paid = t.kind === 'image' || t.kind === 'chat'
    if (paid) {
      if (!process.env.OPENAI_API_KEY) throw new Problem(503, 'На сервере не задан OPENAI_API_KEY')
      const pref = (await tx.query('SELECT prefs FROM studio_preferences WHERE owner_id=$1', [owner]))
        .rows[0]?.prefs
      if (pref?.enabled !== true) throw new Problem(409, 'Интеграция OpenAI выключена')
      const totals = (
        await tx.query(
          "SELECT coalesce(sum(reserved) FILTER(WHERE project=$2),0) issue,coalesce(sum(reserved) FILTER(WHERE created>=date_trunc('month',now())),0) AS month FROM studio_jobs WHERE owner_id=$1 AND status NOT IN ('cancelled','failed')",
          [owner, t.project],
        )
      ).rows[0]
      if (
        !pref ||
        !t.reserve ||
        !(
          t.reserve <= pref.run &&
          +totals.issue + t.reserve <= pref.issue &&
          +totals.month + t.reserve <= pref.month
        )
      )
        throw new Problem(409, 'Задайте резерв и проверьте лимиты расходов')
    }
    await tx.query(
      `INSERT INTO studio_jobs(id,owner_id,project,rev,kind,payload,reserved,status) VALUES($1,$2,$3,$4,$5,$6,$7,
        CASE WHEN $5 IN ('sync','restore') AND EXISTS(SELECT FROM api_connections WHERE owner_id=$2 AND service='drive' AND settings->>'enabled'='false') THEN 'held' ELSE 'queued' END)`,
      [t.id, owner, t.project, t.rev, t.kind, t, paid ? t.reserve : 0],
    )
    return { id: t.id }
  }
  async autoSync(owner: number, id: string, rev: number) {
    const row = (
      await this.db.query(
        'SELECT sync_folder FROM studio_projects WHERE id=$1 AND owner_id=$2 AND sync AND rev=$3',
        [id, owner, rev],
      )
    ).rows[0]
    if (row?.sync_folder)
      await this.enqueue(
        owner,
        request.parse({
          id: crypto.randomUUID(),
          project: id,
          rev,
          kind: 'sync',
          folder: row.sync_folder,
        }),
      )
  }
  async tick() {
    if (this.running || this.stopped) return
    this.running = true
    try {
      const job = (
        await this.db.query(`UPDATE studio_jobs SET status='running',updated=now() WHERE id=(
 SELECT id FROM studio_jobs WHERE status='queued' ORDER BY created LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`)
      ).rows[0]
      if (!job) return
      const control = new AbortController()
      this.current = { id: job.id, control }
      try {
        const row = (
          await this.db.query(
            `SELECT v.body FROM studio_versions v JOIN studio_projects p ON p.id=v.project JOIN accounts a ON a.id=p.owner_id JOIN memberships m ON m.account=a.id WHERE v.project=$1 AND v.rev=$2 AND a.id=$3 AND a.status='active' AND m.site=1 AND m.role='Owner'`,
            [job.project, job.rev, job.owner_id],
          )
        ).rows[0]
        if (!row) throw new Problem(403, 'Владелец недоступен')
        const handler = this.handlers[job.kind as Task['kind']]
        if (!handler) throw new Problem(503, 'Сервис недоступен')
        const result = await handler(
          new Storage(this.db, this.root, job.owner_id),
          project.parse(row.body),
          request.parse(job.payload),
          control.signal,
        )
        await this.db.query(
          "UPDATE studio_jobs SET status='done',result=$2,updated=now() WHERE id=$1 AND status='running'",
          [job.id, result],
        )
        if (job.kind === 'build') await this.autoSync(job.owner_id, job.project, job.rev).catch(() => {})
      } catch (e) {
        if (
          !control.signal.aborted &&
          e instanceof NetworkError &&
          [
            'region',
            'auth',
            'tcp',
            'dns',
            'profile',
            'timeout',
            'server',
            'tls',
            'disabled',
            'credits',
            'rate',
            'blocked',
          ].includes(e.reason)
        ) {
          await this.db.query(
            "UPDATE studio_jobs SET status='held',updated=now(),error=$3 WHERE owner_id=$1 AND kind=ANY($2) AND status='queued'",
            [
              job.owner_id,
              ['chat', 'image'].includes(job.kind) ? ['chat', 'image'] : ['sync', 'restore'],
              e.message,
            ],
          )
        }
        const unknown =
          ['image', 'chat'].includes(job.kind) &&
          (!(e instanceof Problem) || (e instanceof NetworkError && e.uncertain))
        await this.db.query(
          "UPDATE studio_jobs SET status=$2,error=$3,updated=now() WHERE id=$1 AND status='running'",
          [
            job.id,
            unknown ? 'unknown' : 'failed',
            e instanceof Problem
              ? e.message + (unknown ? ' Сверьте списание у провайдера перед повтором.' : '')
              : unknown
                ? 'Проверьте операцию у провайдера перед повтором'
                : 'Не удалось выполнить операцию',
          ],
        )
      }
    } finally {
      this.current = undefined
      this.running = false
    }
  }
  async start() {
    // Один процесс приложения на стенде. Незавершённые платные запросы не переотправляем.
    if ((await this.db.query("SELECT to_regclass('studio_jobs') jobs")).rows[0].jobs)
      await this.db.query(
        "UPDATE studio_jobs SET status=CASE WHEN kind IN ('chat','image','restore') THEN 'unknown' ELSE 'queued' END WHERE status='running'",
      )

    this.timer = setInterval(() => this.tick().catch(() => {}), 500)
    this.timer.unref()
  }
  async close() {
    this.stopped = true
    clearInterval(this.timer)
    while (this.running) await new Promise((r) => setTimeout(r, 50))
  }
}
