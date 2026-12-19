import type { Pool } from 'pg'
import { transaction } from '../core/database.ts'
import { open, seal } from './vault.ts'
import { event } from '../auth/access.ts'

export function rotate(db: Pool) {
  return transaction(db, async (c) => {
    await c.query('LOCK TABLE accounts,profiles IN SHARE ROW EXCLUSIVE MODE')
    const encrypt = (scope: string, value: string) => seal(scope, open(scope, value))
    for (const { account, payload } of (await c.query('SELECT * FROM profiles')).rows) {
      await c.query('UPDATE profiles SET payload=$1 WHERE account=$2', [
        encrypt('profile' + account, payload),
        account,
      ])
    }
    for (const { id, secret } of (
      await c.query('SELECT id,secret FROM accounts WHERE secret IS NOT NULL')
    ).rows) {
      await c.query('UPDATE accounts SET secret=$1 WHERE id=$2', [encrypt('totp' + id, secret), id])
    }
    await c.query(
      'UPDATE accounts SET pending_secret=NULL,pending_until=NULL WHERE pending_secret IS NOT NULL',
    )
    for (const row of (
      await c.query(
        'SELECT owner_id,drive_token FROM studio_preferences WHERE drive_token IS NOT NULL FOR UPDATE',
      )
    ).rows)
      await c.query('UPDATE studio_preferences SET drive_token=$2 WHERE owner_id=$1', [
        row.owner_id,
        encrypt('drive' + row.owner_id, row.drive_token),
      ])
    await event(c, null, 'Ротация ключей')
  })
}
export function prune(db: Pool, days: number) {
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw Error('Укажите срок в днях')
  return transaction(db, async (c) => {
    await c.query('DELETE FROM sessions WHERE expires_at<=now()')
    await c.query('DELETE FROM invitations WHERE expires_at<=now()')
    await c.query(
      'UPDATE accounts SET pending_secret=NULL,pending_until=NULL WHERE pending_until<=now()',
    )
    await c.query("DELETE FROM events WHERE stamp<now()-$1*interval '1 day'", [days])
    await c.query(
      "DELETE FROM accounts WHERE status IN ('pending','invited') AND created_at<now()-$1*interval '1 day' AND NOT EXISTS(SELECT FROM invitations WHERE account=id)",
      [days],
    )
    await c.query(
      "DELETE FROM daily_statistics d USING sites s WHERE d.site=s.id AND d.day<=(now() AT TIME ZONE 'Europe/Moscow')::date-s.retention",
    )
    await event(c, null, 'Очистка по сроку хранения')
  })
}
