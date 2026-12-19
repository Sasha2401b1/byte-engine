import { siteState } from '../core/state.ts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Services, Module } from '../core/module.ts'
import { Problem } from '../core/config.ts'
import { transaction } from '../core/database.ts'
import { credentials, matches } from './password.ts'
import { actor, allowed, digest, event, owner, requireRight, token } from './access.ts'
import { verify } from '../users/factor.ts'
declare module 'fastify' {
  interface FastifyRequest {
    sessionDigest?: string
    pageCsrf?: string
  }
}
const ttl = 8 * 3600
const publishing = [
  '/materials',
  '/materials/:id',
  '/pdf',
  '/step',
  '/pdf/:id',
  '/previous/:id',
  '/comics',
  '/comics/:id',
  '/comics/:id/:page/:position.webp',
  '/preview/comics/*',
  '/preview/assets/*',
]
export class Auth implements Module {
  async register(app: FastifyInstance, services: Services) {
    const { db, config, admin } = services
    const { base } = config
    const options = {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure: config.secure,
      maxAge: ttl,
    } as const
    const session = config.secure ? '__Host-byte' : 'byte',
      challenge = session + '-challenge'
    const current = (req: FastifyRequest) => req.cookies[session] ?? ''
    const csrf = (req: FastifyRequest) => digest('csrf:' + current(req))
    app.addHook('onRequest', async (req, reply) => {
      if (!/^(localhost|127\.0\.0\.1|byteznaniy\.ru)(:\d{1,5})?$/i.test(req.headers.host ?? ''))
        throw new Problem(421, 'Неизвестный сайт')
      const route = req.routeOptions.url ?? ''
      if (/^\/(admin|panel)(\/|$)/.test(req.url.split('?')[0]))
        throw new Problem(404, 'Страница не найдена')
      const panel = route === base || route.startsWith(base + '/')
      const school =
        config.education && (route === '/login' || route === '/cabinet' || route.startsWith('/cabinet/'))
      if (!panel && !school) return
      reply.header('Cache-Control', 'private, no-store')
      const path = school ? route : route.slice(base.length)
      if (path.startsWith('/static/')) return
      const login = ['/login', '/register', '/recover'].includes(path)
      if (!login) {
        req.sessionDigest = digest(current(req))
        req.actor = await actor(db, req.sessionDigest)
        if (path === '/studio' || path === '/studio/openai' || path === '/studio/network')
          req.pageCsrf = csrf(req)
        if (school) req.pageCsrf = csrf(req)
        if (!req.actor) {
          if (route === '/cabinet' && req.method === 'GET') return reply.redirect('/login')
          if (!path) return reply.redirect(base + '/login')
          throw new Problem(401, 'Войдите в панель заново')
        }
        if (publishing.includes(path)) requireRight(req.actor, 'publish')
        else if (path === '/statistics') requireRight(req.actor, 'statistics')
        else if (!school && !['', '/logout', '/account', '/account/:operation'].includes(path))
          requireRight(req.actor, 'owner')
      }
      if (!['GET', 'HEAD'].includes(req.method)) {
        const expected = login ? req.cookies[challenge] : csrf(req)
        if (!expected || req.headers['x-csrf-token'] !== expected)
          throw new Problem(403, 'Обновите страницу для подтверждения запроса')
      }
    })
    app.addHook('onResponse', async (req, res) => {
      const route = req.routeOptions.url
      if (
        req.actor &&
        route?.startsWith(base + '/') &&
        publishing.includes(route.slice(base.length)) &&
        ['POST', 'PUT'].includes(req.method)
      ) {
        try {
          await event(
            db,
            req.actor.id,
            'Редакция · ' + req.method + ' ' + route.slice(base.length) + ' · ' + res.statusCode,
          )
        } catch {
          req.log.error('Не удалось записать событие редакции')
        }
      }
    })
    siteState(app, services, session)
    for (const entry of config.education ? [base, ''] : [base]) {
      app.get(entry + '/login', async (_, reply) => {
        const nonce = token()
        reply.setCookie(challenge, nonce, options)
        if (!entry)
          return reply.type('text/html').send(await admin.render('school-login', { csrf: nonce }))
        return reply.type('text/html').send(
          await admin.render('login', {
            csrf: nonce,
            registration: (await db.query('SELECT registration FROM sites WHERE id=1')).rows[0]
              .registration,
          }),
        )
      })
      app.post(
        entry + '/login',
        { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } },
        async (req, reply) => {
          const input = credentials.parse(req.body)
          const key = token()
          const ok = await transaction(db, async (c) => {
            const user = (
              await c.query('SELECT * FROM accounts WHERE login=$1 FOR UPDATE', [input.login])
            ).rows[0]
            if (
              !(await matches(input.password, user?.password_hash)) ||
              user.status !== 'active' ||
              !(await verify(c, user, input.code))
            ) {
              await event(c, user?.id ?? null, 'Отказ во входе')
              return false
            }
            await c.query('DELETE FROM sessions WHERE expires_at<=now() OR digest=$1', [
              digest(current(req)),
            ])
            await c.query(
              "INSERT INTO sessions(digest,administrator,expires_at) VALUES($1,$2,now()+$3*interval '1 second')",
              [digest(key), user.id, ttl],
            )
            await c.query('UPDATE accounts SET last_login=now() WHERE id=$1', [user.id])
            await event(c, user.id, 'Вход')
            return true
          })
          if (!ok) throw new Problem(401, 'Проверьте логин, пароль, код и статус записи')
          reply.clearCookie(challenge, options).setCookie(session, key, options)
          return { ok: true }
        },
      )
    }
    for (const entry of config.education ? [base, '/cabinet'] : [base])
      app.post(entry + '/logout', async (req, reply) => {
        await db.query('DELETE FROM sessions WHERE digest=$1', [digest(current(req))])
        await event(db, req.actor!.id, 'Выход')
        reply.clearCookie(session, options)
        return { ok: true }
      })
    app.get(base, async (req, reply) =>
      reply.type('text/html').send(
        await admin.render('panel', {
          csrf: csrf(req),
          education: config.education,
          subjects: (await db.query('SELECT id,name FROM subjects ORDER BY name')).rows,
          publish: allowed(req.actor, 'publish'),
          owner: owner(req.actor),
        }),
      ),
    )
  }
}
