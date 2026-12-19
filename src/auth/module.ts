import { createHash, randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Services, Module } from '../core/module.ts'
import { Problem } from '../core/config.ts'
import { credentials, matches } from './password.ts'

const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const token = () => randomBytes(32).toString('hex')
const ttl = 8 * 3600
export class Auth implements Module {
  async register(app: FastifyInstance, { db, config, admin }: Services) {
    const options = {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure: config.secure,
      maxAge: ttl,
    } as const
    const session = config.secure ? '__Host-byte' : 'byte'
    const challenge = session + '-challenge'
    const current = (req: FastifyRequest) => req.cookies[session] ?? ''
    const csrf = (req: FastifyRequest) => digest('csrf:' + current(req))
    let verifying = false
    // Проверка до чтения тела, в том числе для загрузок файлов.
    app.addHook('onRequest', async (req, reply) => {
      const path = req.routeOptions.url
      if (!path?.startsWith('/admin')) return
      reply.header('Cache-Control', 'private, no-store')
      const login = path === '/admin/login'
      if (!login) {
        const row = await db.query(
          'SELECT 1 FROM sessions WHERE digest=$1 AND expires_at>now() AND administrator=1',
          [digest(current(req))],
        )
        if (!row.rowCount) {
          if (path === '/admin') return reply.redirect('/admin/login')
          throw new Problem(401, 'Войдите в панель заново')
        }
      }
      if (!['GET', 'HEAD'].includes(req.method)) {
        const expected = login ? req.cookies[challenge] : csrf(req)
        if (!expected || req.headers['x-csrf-token'] !== expected)
          throw new Problem(403, 'Обновите страницу для подтверждения запроса')
      }
    })
    app.get('/admin/login', async (_, reply) => {
      const nonce = token()
      reply.setCookie(challenge, nonce, options)
      return reply.type('text/html').send(await admin.render('login', { csrf: nonce }))
    })
    app.post(
      '/admin/login',
      { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } },
      async (req, reply) => {
        const input = credentials.parse(req.body)
        if (verifying) throw new Problem(429, 'Попробуйте ещё раз через минуту')
        verifying = true
        try {
          const result = await db.query('SELECT password_hash FROM administrators WHERE login=$1', [
            input.login,
          ])
          if (!(await matches(input.password, result.rows[0]?.password_hash)))
            throw new Problem(401, 'Неверный логин или пароль')
        } finally {
          verifying = false
        }
        const key = token()
        await db.query('DELETE FROM sessions WHERE expires_at<=now() OR digest=$1', [
          digest(current(req)),
        ])
        await db.query("INSERT INTO sessions VALUES($1,1,now()+$2*interval '1 second')", [
          digest(key),
          ttl,
        ])
        reply.clearCookie(challenge, options).setCookie(session, key, options)
        return { ok: true }
      },
    )
    app.post('/admin/logout', async (req, reply) => {
      await db.query('DELETE FROM sessions WHERE digest=$1', [digest(current(req))])
      reply.clearCookie(session, options)
      return { ok: true }
    })
    app.get('/admin', async (req, reply) =>
      reply.type('text/html').send(await admin.render('panel', { csrf: csrf(req) })),
    )
  }
}
