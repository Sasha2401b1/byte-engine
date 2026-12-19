import pg from 'pg'
import { readFile, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'

export function connect() {
  if (!process.env.PGDATABASE) throw Error('Укажите PGDATABASE и параметры подключения PostgreSQL')
  const db = new pg.Pool({ max: 5, connectionTimeoutMillis: 5000, statement_timeout: 10000 })
  db.on('error', () => console.error('Разрыв соединения с PostgreSQL'))
  return db
}
export async function transaction<T>(db: pg.Pool, work: (client: pg.PoolClient) => Promise<T>) {
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    const value = await work(client)
    await client.query('COMMIT')
    return value
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}
export async function migrate(db: pg.Pool) {
  await transaction(db, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(394191)')
    await client.query(
      'CREATE TABLE IF NOT EXISTS migrations(name text PRIMARY KEY, digest text NOT NULL, applied_at timestamptz DEFAULT now())',
    )
    for (const name of (await readdir('migrations')).filter((n) => /^\d+\.sql$/.test(n)).sort()) {
      const sql = await readFile('migrations/' + name, 'utf8')
      const digest = createHash('sha256').update(sql).digest('hex')
      const result = await client.query('SELECT digest FROM migrations WHERE name=$1', [name])
      if (result.rowCount) {
        if (result.rows[0].digest !== digest) throw Error('Изменена применённая миграция ' + name)
        continue
      }
      await client.query(sql)
      await client.query('INSERT INTO migrations(name,digest) VALUES ($1,$2)', [name, digest])
    }
  })
}
