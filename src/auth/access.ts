import type { Pool, PoolClient } from 'pg'
import { Problem } from '../core/config.ts'
import { createHash, randomBytes } from 'node:crypto'
export const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export const token = () => randomBytes(32).toString('hex')
export type Actor = { id: number; roles: string[]; permissions: string[] }
declare module 'fastify' {
  interface FastifyRequest {
    actor?: Actor
  }
}
export const owner = (a?: Actor) => !!a?.roles.includes('Owner')
export function allowed(a: Actor | undefined, p: string) {
  return owner(a) || !!a?.permissions.includes(p)
}
export function requireRight(a: Actor, p: string) {
  if (!allowed(a, p)) throw new Problem(403, 'Недостаточно прав')
}
export async function actor(
  db: Pool | PoolClient,
  key: string,
  lock = false,
): Promise<Actor | undefined> {
  if (lock)
    await db.query(
      'SELECT id FROM accounts JOIN sessions ON administrator=id WHERE digest=$1 FOR UPDATE OF accounts',
      [key],
    )
  return (
    await db.query(
      `SELECT a.id,
 ARRAY(SELECT role FROM memberships WHERE account=a.id AND site=1) roles,
 ARRAY(SELECT permission FROM grants WHERE account=a.id AND site=1) permissions
 FROM accounts a JOIN sessions s ON s.administrator=a.id WHERE s.digest=$1 AND s.expires_at>now() AND status='active'`,
      [key],
    )
  ).rows[0]
}
export async function event(db: Pool | PoolClient, id: number | null, action: string, target?: number) {
  await db.query('INSERT INTO events(actor,action,target) VALUES($1,$2,$3)', [id, action, target])
}
export async function revoke(db: PoolClient, id: number) {
  await db.query('DELETE FROM sessions WHERE administrator=$1', [id])
  await db.query('DELETE FROM invitations WHERE account=$1', [id])
  await db.query('UPDATE accounts SET pending_secret=NULL,pending_until=NULL WHERE id=$1', [id])
}
