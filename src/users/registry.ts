import { z } from 'zod'
import { parse } from 'csv-parse/sync'
import type { PoolClient } from 'pg'
import { Problem } from '../core/config.ts'
import { digest, event, owner, revoke, token, type Actor } from '../auth/access.ts'
import { seal } from './vault.ts'
const field = z.string().trim().max(80).default('')
export const profile = z.strictObject({
  login: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_.-]{3,64}$/),
  surname: field,
  name: field,
  middle: field,
  email: z.union([z.email(), z.literal('')]).default(''),
  group: z.string().trim().max(16).default(''),
})
export async function create(c: PoolClient, data: z.infer<typeof profile>, password?: string) {
  const { login, group, ...info } = data
  const id = (
    await c.query(
      'INSERT INTO accounts(login,password_hash,status) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',
      [login, password, password ? 'pending' : 'invited'],
    )
  ).rows[0]?.id
  if (!id) throw new Problem(409, 'Логин занят')
  await c.query("INSERT INTO memberships VALUES($1,1,'Student')", [id])
  if (group)
    await c.query('INSERT INTO classrooms(site,class_name,account) VALUES(1,$1,$2)', [group, id])
  if (Object.values(info).some(Boolean))
    await c.query('INSERT INTO profiles VALUES($1,$2)', [id, seal('profile' + id, JSON.stringify(info))])
  return id
}
async function invite(c: PoolClient, id: number) {
  const key = token()
  await c.query(
    "INSERT INTO invitations VALUES($1,$2,now()+interval '30 minutes') ON CONFLICT(account) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at",
    [id, digest(key)],
  )
  return key
}
export async function batch(c: PoolClient, a: Actor, operation: string, body: unknown) {
  let rows
  if (operation === 'create') rows = [profile.parse(body)]
  else {
    try {
      const csv = z.object({ csv: z.string().max(50000) }).parse(body).csv
      rows = z
        .array(profile)
        .min(1)
        .max(100)
        .parse(parse(csv, { columns: true, bom: true, skip_empty_lines: true, trim: true }))
    } catch {
      throw new Problem(400, 'Проверьте CSV и заголовки. Максимум 100 строк')
    }
  }
  const logins = rows.map((r) => r.login)
  const seen = new Set<string>(
    (await c.query('SELECT login FROM accounts WHERE login=ANY($1)', [logins])).rows.map((r) => r.login),
  )
  const preview = rows.map((r) => {
    const duplicate = seen.has(r.login)
    seen.add(r.login)
    return { ...r, duplicate }
  })
  if (operation === 'preview') return { preview }
  if (preview.some((r) => r.duplicate)) throw new Problem(409, 'Есть повторяющиеся логины')
  const links = []
  for (const row of rows) {
    const id = await create(c, row)
    await event(c, a.id, 'Создание', id)
    links.push({ login: row.login, key: await invite(c, id) })
  }
  return { links }
}
const privileges = z.object({
  roles: z
    .array(z.enum(['Student', 'Teacher', 'Administrator']))
    .min(1)
    .max(3),
  permissions: z.array(z.enum(['users', 'publish', 'statistics'])).max(3),
  classes: z
    .array(z.object({ group: z.string().trim().min(1).max(16), subject: z.string().trim().max(80) }))
    .max(100),
})
export async function manage(c: PoolClient, a: Actor, op: string, body: unknown) {
  const { id } = z.object({ id: z.number().int().positive() }).parse(body)
  if (id === 1 || id === a.id) throw new Problem(403, 'Защищённая запись')
  const u = (await c.query('SELECT * FROM accounts WHERE id=$1 FOR UPDATE', [id])).rows[0]
  if (!u) throw new Problem(404, 'Запись отсутствует')
  if (
    !owner(a) &&
    (op === 'rights' ||
      op === 'erase' ||
      (
        await c.query(
          "SELECT FROM memberships WHERE account=$1 AND role<>'Student' UNION ALL SELECT FROM grants WHERE account=$1",
          [id],
        )
      ).rowCount)
  )
    throw new Problem(403, 'Нужны права владельца')
  await event(c, a.id, op, id)
  if (op === 'invite' && ['active', 'invited'].includes(u.status))
    return { links: [{ login: u.login, key: await invite(c, id) }] }
  await revoke(c, id)
  if (op === 'rights' && u.status === 'active') {
    const p = privileges.parse(body)
    await c.query('DELETE FROM memberships WHERE account=$1', [id])
    await c.query('DELETE FROM grants WHERE account=$1', [id])
    await c.query('DELETE FROM classrooms WHERE account=$1', [id])
    for (const role of new Set(p.roles))
      await c.query('INSERT INTO memberships VALUES($1,1,$2)', [id, role])
    for (const grant of new Set(p.permissions))
      await c.query('INSERT INTO grants VALUES($1,1,$2)', [id, grant])
    for (const row of p.classes)
      await c.query('INSERT INTO classrooms VALUES(1,$1,$2,$3) ON CONFLICT DO NOTHING', [
        row.group,
        id,
        row.subject,
      ])
  } else if (op === 'erase' && u.status === 'archived') {
    await c.query('DELETE FROM accounts WHERE id=$1', [id])
  } else if (op !== 'revoke') {
    const transitions: Record<string, string> = {
      'pending:approve': 'active',
      'active:block': 'blocked',
      'blocked:unblock': 'active',
    }
    const status = op === 'archive' ? 'archived' : transitions[u.status + ':' + op]
    if (!status) throw new Problem(409, 'Действие недоступно для этого статуса')
    await c.query('UPDATE accounts SET status=$1 WHERE id=$2', [status, id])
  }
  return { ok: true }
}
