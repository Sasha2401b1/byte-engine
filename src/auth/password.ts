import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { Pool } from 'pg'
import { z } from 'zod'
export const credentials = z.object({
  login: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
})
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  )
}
export async function matches(password: string, stored: string | undefined) {
  const [salt, value] = stored?.split(':') ?? ['invalid', '00'.repeat(64)]
  const key = await derive(password, salt)
  return timingSafeEqual(key, Buffer.from(value, 'hex')) && !!stored
}
export async function createOwner(db: Pool, login: string, password: string) {
  const input = credentials.parse({ login, password })
  if (password.length < 12) throw Error('Пароль должен содержать минимум 12 символов')
  const salt = randomBytes(16).toString('hex')
  const key = await derive(password, salt)
  await db.query('INSERT INTO administrators(login,password_hash) VALUES ($1,$2)', [
    input.login,
    salt + ':' + key.toString('hex'),
  ])
}
