import { connection } from '../network/client.ts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Queue } from './queue.ts'
import { transaction } from '../core/database.ts'
import { Problem } from '../core/config.ts'
import { models, prefs } from './provider.ts'
import { z } from 'zod'

const config = prefs
  .pick({
    enabled: true,
    chatModel: true,
    imageModel: true,
    quality: true,
    size: true,
    run: true,
    issue: true,
    month: true,
    tariffs: true,
  })
  .strict()
export function openaiRoutes(
  app: FastifyInstance,
  prefix: string,
  queue: Queue,
  view: (csrf: string) => Promise<string>,
) {
  const db = queue.db
  app.get(prefix + '/openai', async (req, reply) =>
    reply.type('text/html').send(await view(req.studioCsrf!)),
  )
  app.get(prefix + '/openai/config', async (req) => {
    const owner = req.actor!.id
    const row = (await db.query('SELECT prefs FROM studio_preferences WHERE owner_id=$1', [owner]))
      .rows[0]
    const stats = (
      await db.query(
        `SELECT to_char(date_trunc('month',created),'YYYY-MM') AS month, count(*) AS requests,
    sum(reserved) AS reserved, sum((result->>'calculated')::numeric) AS calculated,
    count(result->>'calculated') AS known, count(*) FILTER(WHERE status='unknown') AS uncertain
    FROM studio_jobs WHERE owner_id=$1 AND kind IN ('chat','image') AND status NOT IN ('failed','cancelled')
    GROUP BY 1 ORDER BY 1 DESC LIMIT 12`,
        [owner],
      )
    ).rows
    return {
      keyPresent: !!process.env.OPENAI_API_KEY,
      settings: config.strip().parse(row?.prefs ?? {}),
      stats,
    }
  })
  async function save(req: FastifyRequest, disable = false) {
    const owner = req.actor!.id
    const settings = disable
      ? { enabled: false as const }
      : config.extend({ enabled: z.boolean() }).parse(req.body)
    if (settings.enabled && !process.env.OPENAI_API_KEY)
      throw new Problem(409, 'Сначала установите ключ на сервере')
    if (
      'tariffs' in settings &&
      settings.enabled &&
      new Set(settings.tariffs.map((r) => r.key)).size !== settings.tariffs.length
    )
      throw new Problem(400, 'Повтор тарифа')
    await saveOpenAI(queue, owner, settings)
    return settings
  }
  app.post(prefix + '/openai/config', async (req) => save(req))
  app.post(prefix + '/openai/disable', async (req) => save(req, true))
  // Только явная проверка владельцем. Запрос не создаёт задание генерации.
  app.get(prefix + '/models', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    try {
      return await models(await connection(db, req.actor!.id, 'openai'))
    } catch (e) {
      if (e instanceof Problem) throw e
      throw new Problem(502, 'Нет ответа со списком моделей. Проверьте сеть и повторите проверку.')
    }
  })
}

export async function saveOpenAI(
  queue: Queue,
  owner: number,
  settings: { enabled: boolean },
  saveNetwork?: (tx: import('pg').PoolClient) => Promise<void>,
) {
  const cancelled = await transaction(queue.db, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(9944,$1)', [owner])
    if (saveNetwork) await saveNetwork(tx)
    await tx.query(
      'INSERT INTO studio_preferences(owner_id,prefs) VALUES($1,$2) ON CONFLICT(owner_id) DO UPDATE SET prefs=studio_preferences.prefs || excluded.prefs',
      [owner, settings],
    )
    if (settings.enabled) return []
    return (
      await tx.query(
        `UPDATE studio_jobs SET status=CASE WHEN status='running' THEN 'unknown' ELSE 'cancelled' END,updated=now()
      WHERE owner_id=$1 AND kind IN ('chat','image') AND status IN ('queued','running','held') RETURNING id`,
        [owner],
      )
    ).rows
  })
  if (cancelled.some((r) => r.id === queue.current?.id)) queue.current?.control.abort()
}
