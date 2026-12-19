import type { PoolClient } from 'pg'
import { TOTP, Secret } from 'otpauth'
import qr from 'qrcode-generator'
import { randomBytes } from 'node:crypto'
import { digest, revoke } from '../auth/access.ts'
import { open, seal } from './vault.ts'
import { Problem } from '../core/config.ts'
type User = {
  id: number
  login: string
  secret: string | null
  last_step: string | null
  backups: string[]
  pending_secret: string | null
}
function step(secret: string, code: string) {
  const timestamp = Date.now()
  const delta = new TOTP({ secret }).validate({ token: code, window: 1, timestamp })
  return delta === null ? null : Math.floor(timestamp / 30000) + delta
}
export async function verify(c: PoolClient, u: User, code = '') {
  if (!u.secret) return true
  if (u.backups.includes(digest(code))) {
    await c.query('UPDATE accounts SET backups=array_remove(backups,$1) WHERE id=$2', [
      digest(code),
      u.id,
    ])
    return true
  }
  const n = step(open('totp' + u.id, u.secret), code)
  if (n === null || n <= Number(u.last_step)) return false
  await c.query('UPDATE accounts SET last_step=$1 WHERE id=$2', [n, u.id])
  return true
}
export async function factor(c: PoolClient, u: User, action: string, code: string) {
  if (action === 'disable' && u.secret && (await verify(c, u, code))) {
    await c.query("UPDATE accounts SET secret=NULL,last_step=NULL,backups='{}' WHERE id=$1", [u.id])
    await revoke(c, u.id)
    return { logout: true }
  }
  if (action === 'begin' && !u.secret) {
    const secret = new Secret({ size: 20 }).base32
    const image = qr(0, 'M')
    image.addData(new TOTP({ secret, label: u.login, issuer: 'Byte Engine' }).toString())
    image.make()
    await c.query(
      "UPDATE accounts SET pending_secret=$1,pending_until=now()+interval '10 minutes' WHERE id=$2",
      [seal('totp' + u.id, secret), u.id],
    )
    return { image: image.createDataURL(5), secret }
  }
  if (action === 'confirm' && !u.secret && u.pending_secret) {
    const n = step(open('totp' + u.id, u.pending_secret), code)
    if (n !== null) {
      const codes = Array.from({ length: 8 }, () => randomBytes(10).toString('hex'))
      const r = await c.query(
        'UPDATE accounts SET secret=pending_secret,last_step=$1,backups=$2 WHERE id=$3 AND pending_until>now()',
        [n, codes.map(digest), u.id],
      )
      if (r.rowCount) {
        await revoke(c, u.id)
        return { codes }
      }
    }
  }
  throw new Problem(403, 'Проверьте код и срок подключения')
}
