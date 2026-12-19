import { Problem } from '../core/config.ts'
let busy = false
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { Pool } from 'pg'
import { z } from 'zod'
export const credentials = z.object({
  code: z.string().max(32).optional(),
  login: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
})
async function derive(password: string, salt: string) {
  if (busy) throw new Problem(429, 'Дождитесь окончания проверки')
  busy = true
  try {
    return await new Promise<Buffer>((resolve, reject) =>
      scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }, (err, key) =>
        err ? reject(err) : resolve(key),
      ),
    )
  } finally {
    busy = false
  }
}
export async function matches(password: string, stored: string | undefined) {
  const [salt, value] = stored?.split(':') ?? ['invalid', '00'.repeat(64)]
  const key = await derive(password, salt)
  return timingSafeEqual(key, Buffer.from(value, 'hex')) && !!stored
}
export async function createOwner(db: Pool, login: string, password: string) {
  const input = credentials.parse({ login, password })
  await db.query("INSERT INTO accounts(id,login,password_hash,status) VALUES (1,$1,$2,'active')", [
    input.login,
    await hash(password),
  ])
}
export async function hash(password: string) {
  z.string().min(12).max(256).parse(password)
  const salt = randomBytes(16).toString('hex')
  return salt + ':' + (await derive(password, salt)).toString('hex')
}
