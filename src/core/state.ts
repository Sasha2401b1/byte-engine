import type { FastifyInstance } from 'fastify'
import type { Services } from './module.ts'
import { actor, digest, owner } from '../auth/access.ts'
export function siteState(app: FastifyInstance, { db, config, admin }: Services, session: string) {
  app.addHook('onRequest', async (req, reply) => {
    const path = req.routeOptions.url ?? ''
    if (path === config.base || path.startsWith(config.base + '/')) return
    const key = req.cookies[session]
    if (key) req.actor = await actor(db, digest(key))
    if (owner(req.actor)) return
    const site = (await db.query('SELECT maintenance,message FROM sites WHERE id=1')).rows[0]
    if (site.maintenance)
      return reply
        .code(503)
        .header('Retry-After', '300')
        .header('Cache-Control', 'no-store')
        .type('text/html')
        .send(await admin.render('maintenance', { message: site.message }))
  })
  app.addHook('onSend', async (req, res, payload) => {
    if (owner(req.actor)) res.header('Cache-Control', 'private, no-store')
    return payload
  })
}
