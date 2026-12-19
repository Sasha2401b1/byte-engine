import type { FastifyInstance } from 'fastify'
import type { PoolClient } from 'pg'
import { Problem } from '../core/config.ts'
import { transaction } from '../core/database.ts'
import type { Queue } from '../studio/queue.ts'
import { saveOpenAI } from '../studio/openai.ts'
import { models } from '../studio/provider.ts'
import { checkDrive } from '../studio/drive.ts'
import {
  configuration,
  connection,
  messages,
  NetworkError,
  profiles,
  localAddress,
  services,
  serviceId,
  settings,
  type Service,
  type Connection,
} from './client.ts'

const checks: Record<Service, (net: Connection) => Promise<string>> = {
  async openai(net) {
    if (!process.env.OPENAI_API_KEY) throw new Problem(409, 'Установите OPENAI_API_KEY на сервере')
    const result = await models(net)
    return (
      'Получен список моделей. Чат — ' +
      result.chat.length +
      ', изображения — ' +
      result.image.length +
      '.'
    )
  },
  drive: checkDrive,
  async xai(net) {
    const key = process.env.XAI_API_KEY
    if (!key) throw new Problem(409, 'Для проверки списка моделей задайте XAI_API_KEY на сервере')
    return net.run(async () => {
      const r = await net.request(
        'https://api.x.ai/v1/models',
        { headers: { Authorization: 'Bearer ' + key } },
        true,
      )
      if (!Array.isArray((await r.json()).data)) throw new NetworkError('invalid')
      return 'Список моделей доступен. Генерация Grok не подключена.'
    }, true)
  },
}
export function networkRoutes(
  app: FastifyInstance,
  prefix: string,
  queue: Queue,
  view: (csrf: string) => Promise<string>,
) {
  const db = queue.db,
    base = prefix + '/network'
  app.get(base, async (req, reply) => reply.type('text/html').send(await view(req.studioCsrf!)))
  async function status(owner: number, id: Service) {
    const state = await configuration(db, owner, id)
    const list = profiles(id)
    let available = true
    try {
      localAddress(id, state.config.profile)
    } catch {
      available = false
    }
    const held = (
      await db.query(
        "SELECT count(*)::int AS count FROM studio_jobs WHERE owner_id=$1 AND status='held' AND kind=ANY($2)",
        [owner, kinds(id)],
      )
    ).rows[0].count
    return { ...state, id, name: services[id].name, profiles: [...list.keys()], available, held }
  }
  app.get(base + '/list', async (req) => ({
    messages,
    items: await Promise.all(serviceId.options.map((id) => status(req.actor!.id, id))),
  }))
  app.post<{ Params: { service: string } }>(base + '/:service', async (req) => {
    const owner = req.actor!.id,
      id = serviceId.parse(req.params.service),
      value = settings.parse(req.body)
    if (!profiles(id).has(value.profile)) {
      const old = await configuration(db, owner, id)
      if (value.enabled || value.profile !== old.config.profile) throw new NetworkError('profile')
    }
    if (id === 'openai' && value.enabled && !process.env.OPENAI_API_KEY)
      throw new Problem(409, 'Сначала установите ключ OpenAI на сервере')
    const save = async (tx: PoolClient) => {
      await tx.query(
        `INSERT INTO api_connections(owner_id,service,settings) VALUES($1,$2,$3)
        ON CONFLICT(owner_id,service) DO UPDATE SET settings=excluded.settings,checked=NULL,latency=NULL,failure=NULL,
        succeeded=CASE WHEN api_connections.settings->>'profile'=excluded.settings->>'profile' THEN api_connections.succeeded END`,
        [owner, id, value],
      )
      if (id === 'drive' && !value.enabled)
        await tx.query(
          "UPDATE studio_jobs SET status='held',updated=now() WHERE owner_id=$1 AND kind IN ('sync','restore') AND status='queued'",
          [owner],
        )
    }
    if (id === 'openai') await saveOpenAI(queue, owner, { enabled: value.enabled }, save)
    else await transaction(db, save)
    return status(owner, id)
  })
  app.post<{ Params: { service: string } }>(base + '/:service/check', async (req) => {
    const owner = req.actor!.id,
      id = serviceId.parse(req.params.service)
    const net = await connection(db, owner, id)
    return { message: await checks[id](net) }
  })
  app.post<{ Params: { service: string } }>(base + '/:service/resume', async (req) => {
    const owner = req.actor!.id,
      id = serviceId.parse(req.params.service)
    const state = await status(owner, id)
    if (!state.config.enabled || !state.available || state.failure || !state.checked)
      throw new Problem(409, 'Включите подключение и выполните успешную проверку')
    const result = await db.query(
      "UPDATE studio_jobs SET status='queued',updated=now(),error=NULL WHERE owner_id=$1 AND status='held' AND kind=ANY($2)",
      [owner, kinds(id)],
    )
    return { count: result.rowCount }
  })
}
function kinds(service: Service) {
  return service === 'openai' ? ['chat', 'image'] : service === 'drive' ? ['sync', 'restore'] : []
}
