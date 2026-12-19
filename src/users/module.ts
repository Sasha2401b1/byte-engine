import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import type { Module, Services } from '../core/module.ts'
import { Problem } from '../core/config.ts'
import { transaction } from '../core/database.ts'
import { hash, matches } from '../auth/password.ts'
import { actor, allowed, digest, event, owner, requireRight, revoke } from '../auth/access.ts'
import { batch, create, manage, profile } from './registry.ts'
import { open } from './vault.ts'
import { factor, verify } from './factor.ts'
const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }
const password = z.string().min(12).max(256)
export class Users implements Module {
  async register(app: FastifyInstance, { config, db }: Services) {
    const { base } = config
    app.post(base + '/register', limit, async (req) =>
      transaction(db, async (c) => {
        if (!(await c.query('SELECT registration FROM sites WHERE id=1 FOR SHARE')).rows[0].registration)
          throw new Problem(403, 'Регистрация закрыта')
        const { password: pass, ...data } = profile.extend({ password }).parse(req.body)
        const id = await create(c, data, await hash(pass))
        await event(c, id, 'Заявка')
        return { ok: true }
      }),
    )
    app.post(base + '/recover', limit, async (req) =>
      transaction(db, async (c) => {
        const data = z
          .object({ key: z.string().length(64), password, code: z.string().max(32).optional() })
          .parse(req.body)
        const u = (
          await c.query(
            "SELECT a.* FROM accounts a JOIN invitations i ON i.account=a.id WHERE i.digest=$1 AND i.expires_at>now() AND a.status IN ('invited','active') FOR UPDATE OF a,i",
            [digest(data.key)],
          )
        ).rows[0]
        if (!u || !(await verify(c, u, data.code)))
          throw new Problem(403, 'Проверьте ссылку и второй фактор')
        await c.query("UPDATE accounts SET password_hash=$1,status='active' WHERE id=$2", [
          await hash(data.password),
          u.id,
        ])
        await revoke(c, u.id)
        await event(c, u.id, 'Установка пароля')
        return { ok: true }
      }),
    )
    app.get(base + '/account', async (req) => {
      const a = req.actor!,
        id = a.id
      const { section } = z.object({ section: z.string().optional() }).parse(req.query)
      const me = (
        await db.query('SELECT login,secret IS NOT NULL AS enabled FROM accounts WHERE id=$1', [id])
      ).rows[0]
      const sessions = (
        await db.query(
          'SELECT session_id,created_at,expires_at FROM sessions WHERE administrator=$1 AND expires_at>now()',
          [id],
        )
      ).rows
      const site = owner(a) ? (await db.query('SELECT * FROM sites WHERE id=1')).rows[0] : undefined
      const events =
        owner(a) && section === 'events'
          ? (await db.query('SELECT stamp,actor,action,target FROM events ORDER BY id DESC LIMIT 150'))
              .rows
          : undefined
      let users
      if (allowed(a, 'users') && ['users', 'rights'].includes(section ?? '')) {
        const rows = (
          await db.query(`SELECT id,login,status,created_at,last_login,payload,
 ARRAY(SELECT role FROM memberships WHERE account=id AND site=1) roles,
 ARRAY(SELECT permission FROM grants WHERE account=id AND site=1) permissions,
 (SELECT json_agg(json_build_object('group',class_name,'subject',subject)) FROM classrooms WHERE account=id AND site=1) classes
 FROM accounts LEFT JOIN profiles ON account=id ORDER BY id DESC`)
        ).rows
        users = rows
          .filter(
            (u) => owner(a) || (!u.permissions.length && u.roles.every((r: string) => r === 'Student')),
          )
          .map(({ payload, ...u }) => ({
            ...u,
            ...(payload ? JSON.parse(open('profile' + u.id, payload)) : {}),
          }))
        await event(db, id, 'Просмотр пользователей')
      }
      return {
        ...me,
        ...a,
        sessions,
        site,
        events,
        users,
        manage: allowed(a, 'users'),
        statistics: allowed(a, 'statistics'),
      }
    })
    app.post<{ Params: { operation: string } }>(
      base + '/account/:operation',
      { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
      async (req) =>
        transaction(db, async (c) => {
          const op = req.params.operation
          const a = await actor(c, req.sessionDigest!, true)
          if (!a) throw new Problem(401, 'Повторите вход')
          const id = a.id
          if (['create', 'preview', 'import'].includes(op)) {
            requireRight(a, 'users')
            return batch(c, a, op, req.body)
          }
          if (
            ['approve', 'block', 'unblock', 'archive', 'erase', 'invite', 'revoke', 'rights'].includes(
              op,
            )
          ) {
            requireRight(a, 'users')
            return manage(c, a, op, req.body)
          }
          if (op === 'site') {
            requireRight(a, 'owner')
            const p = z
              .object({
                registration: z.boolean(),
                maintenance: z.boolean(),
                message: z.string().trim().min(1).max(500),
                retention: z.number().int().min(1).max(3650),
                analytics: z.object({
                  ya: z.string().regex(/^\d{0,12}$/),
                  ga: z.string().regex(/^(G-[A-Z0-9]{4,16})?$/),
                  yandex: z.boolean(),
                  google: z.boolean(),
                }),
              })
              .parse(req.body)
            await c.query(
              'UPDATE sites SET registration=$1,maintenance=$2,message=$3,retention=$4,analytics=$5 WHERE id=1',
              [p.registration, p.maintenance, p.message, p.retention, p.analytics],
            )
            await event(c, id, 'Настройки сайта')
            return { ok: true }
          }
          if (op === 'end') {
            const { session } = z.object({ session: z.uuid().optional() }).parse(req.body)
            await c.query(
              'DELETE FROM sessions WHERE administrator=$1 AND ($2::uuid IS NULL OR session_id=$2)',
              [id, session],
            )
            await event(c, id, 'Завершение сессий')
            return { logout: !session }
          }
          if (!['password', 'begin', 'confirm', 'disable'].includes(op))
            throw new Problem(403, 'Нет разрешения')
          const data = z
            .object({
              current: z.string().max(256),
              password: password.optional(),
              code: z.string().max(32).default(''),
            })
            .parse(req.body)
          const u = (await c.query('SELECT * FROM accounts WHERE id=$1', [id])).rows[0]
          if (!(await matches(data.current, u.password_hash))) throw new Problem(403, 'Проверьте пароль')
          await event(c, id, op)
          if (op !== 'password') return factor(c, u, op, data.code)
          if (!(await verify(c, u, data.code))) throw new Problem(403, 'Проверьте второй фактор')
          await c.query('UPDATE accounts SET password_hash=$1 WHERE id=$2', [
            await hash(password.parse(data.password)),
            id,
          ])
          await revoke(c, id)
          return { logout: true }
        }),
    )
  }
}
