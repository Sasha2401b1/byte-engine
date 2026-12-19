import { configuration, connection, NetworkError, type Connection } from '../network/client.ts'
import sharp from 'sharp'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { open, seal } from '../users/vault.ts'
import { token } from '../auth/access.ts'
import { Problem } from '../core/config.ts'
import { transaction } from '../core/database.ts'
import { Storage, project, assets, sha, digest, type Project } from './model.ts'
import type { Queue, Handler } from './queue.ts'
const fileId = z.string().regex(/^[\w-]{5,200}$/)
const fields =
  'id,name,mimeType,sha256Checksum,size,parents,trashed,ownedByMe,shared,capabilities(canAddChildren)'
const folderMime = 'application/vnd.google-apps.folder'
const error = () => new Problem(409, 'Проверьте подключение и закрытую папку Google Диска')
function credentials() {
  const {
    GOOGLE_CLIENT_ID: client_id,
    GOOGLE_CLIENT_SECRET: client_secret,
    GOOGLE_REDIRECT_URI: redirect_uri,
  } = process.env
  if (!client_id || !client_secret || !redirect_uri || !process.env.BYTE_KEYS)
    throw new Problem(503, 'Настройте OAuth и BYTE_KEYS на сервере')
  return { client_id, client_secret, redirect_uri }
}
async function auth(net: Connection, params: Record<string, string>) {
  return net.run(async () => {
    const r = await net.request('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({ ...credentials(), ...params }),
    })
    const value = await r.json()
    if (!value.access_token) throw new NetworkError('auth')
    return value
  })
}
export class Drive {
  access: string
  signal: AbortSignal
  net: Connection
  constructor(access: string, signal: AbortSignal, net: Connection) {
    this.net = net
    this.access = access
    this.signal = signal
  }
  async call(path: string, options: RequestInit = {}, upload = false) {
    const { config } = await configuration(this.net.db, this.net.owner, 'drive')
    if (!config.enabled) throw new NetworkError('disabled')
    if (config.profile !== this.net.config.profile)
      throw new Problem(409, 'Профиль изменён. Повторите операцию с выбранным профилем.')
    return this.net.run(async () => {
      const response = await this.net.request(
        'https://www.googleapis.com/' + (upload ? 'upload/' : '') + 'drive/v3/files' + path,
        {
          ...options,
          headers: { Authorization: 'Bearer ' + this.access, ...options.headers },
          signal: this.signal,
        },
      )
      if (path.endsWith('?alt=media')) return Buffer.from(await response.arrayBuffer())
      return response.json()
    })
  }
  async meta(id: string) {
    const f = await this.call('/' + fileId.parse(id) + '?fields=' + fields)
    if (f.trashed || f.shared !== false || !f.ownedByMe) throw error()
    return f
  }
  async folder(id: string) {
    const f = await this.meta(id)
    if (f.mimeType !== folderMime || !f.capabilities?.canAddChildren) throw error()
  }
  async list(parent?: string) {
    if (parent) await this.folder(parent)
    const q =
      "trashed=false and 'me' in owners and " +
      (parent ? "'" + fileId.parse(parent) + "' in parents" : "mimeType='" + folderMime + "'")
    let page = '',
      result = []
    do {
      const data = await this.call(
        '?' +
          new URLSearchParams({
            q,
            fields: 'nextPageToken,files(' + fields + ')',
            pageSize: '1000',
            ...(page ? { pageToken: page } : {}),
          }),
      )
      result.push(...data.files.filter((x: { shared: boolean }) => x.shared === false))
      page = data.nextPageToken
    } while (page)
    return result
  }
  async read(id: string, parent: string, limit = 50000000) {
    const info = await this.meta(id)
    if (!info.parents?.includes(parent) || !info.size || +info.size > limit) throw error()
    const b = await this.call('/' + fileId.parse(id) + '?alt=media')
    if (digest(b) !== info.sha256Checksum) throw error()
    return b
  }
  async upload(parent: string, name: string, data: Buffer) {
    const boundary = randomUUID()
    const body = Buffer.concat([
      Buffer.from(
        '--' +
          boundary +
          '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
          JSON.stringify({ name, parents: [parent] }) +
          '\r\n--' +
          boundary +
          '\r\nContent-Type: application/octet-stream\r\n\r\n',
      ),
      data,
      Buffer.from('\r\n--' + boundary + '--\r\n'),
    ])
    const f = await this.call(
      '?uploadType=multipart&fields=' + fields,
      {
        method: 'POST',
        headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
        body: new Uint8Array(body),
      },
      true,
    )
    if (f.shared !== false || f.sha256Checksum !== digest(data)) throw error()
    return f.id as string
  }
}
async function client(db: Pool, owner: number, signal: AbortSignal) {
  const row = (
    await db.query('SELECT drive_token,folder FROM studio_preferences WHERE owner_id=$1', [owner])
  ).rows[0]
  if (!row?.drive_token) throw error()
  const net = await connection(db, owner, 'drive')
  const { access_token } = await auth(net, {
    grant_type: 'refresh_token',
    refresh_token: open('drive' + owner, row.drive_token),
  })
  return { drive: new Drive(access_token, signal, net), folder: row.folder as string }
}
const output = z.object({
  rev: z.int().positive(),
  result: z.object({ png: z.array(sha).min(1).max(64), pdf: sha, zip: sha, mp4: sha }),
})
function exportIds(o: z.infer<typeof output>) {
  return [...o.result.png, o.result.pdf, o.result.zip, o.result.mp4]
}
const manifest = z.object({
  exports: z.array(output).default([]),
  format: z.literal(1),
  project: z.uuid(),
  rev: z.int().positive(),
  versions: z.array(project).min(1),
  files: z.array(
    z.object({
      sha,
      id: fileId,
      mime: z.enum([
        'image/png',
        'application/octet-stream',
        'video/mp4',
        'application/pdf',
        'application/zip',
      ]),
    }),
  ),
  originals: z.array(z.object({ image: sha, original: sha })),
})
export async function sync(s: Storage, d: Drive, parent: string, key: string, rev: number) {
  const versions: Project[] = (
    await s.db.query('SELECT body FROM studio_versions WHERE project=$1 AND rev<=$2 ORDER BY rev', [
      key,
      rev,
    ])
  ).rows.map((r) => project.parse(r.body))
  if (!versions.length || versions.some((p) => p.scope === 'general'))
    throw new Problem(400, 'Личные чаты не копируются')
  const exports = (
    await s.db.query(
      "SELECT rev,result FROM studio_jobs WHERE owner_id=$1 AND project=$2 AND kind='build' AND status='done' AND rev<=$3 ORDER BY created,id",
      [s.owner, key, rev],
    )
  ).rows.map((x) => output.parse(x))
  const ids = new Set([...versions.flatMap(assets), ...exports.flatMap(exportIds)])
  const originals = (
    await s.db.query('SELECT image,original FROM studio_originals WHERE owner_id=$1 AND image=ANY($2)', [
      s.owner,
      [...ids],
    ])
  ).rows
  for (const x of originals) ids.add(x.original)
  const existing = await d.list(parent)
  const files = []
  for (const item of (
    await s.db.query(
      'SELECT sha,mime,bytes FROM studio_files WHERE owner_id=$1 AND sha=ANY($2) ORDER BY sha',
      [s.owner, [...ids]],
    )
  ).rows) {
    const old = existing.find((x) => x.name === item.sha && x.sha256Checksum === item.sha)
    if (item.bytes > 50000000) throw new Problem(413, 'Файл превышает 50 МБ')
    const id = old?.id ?? (await d.upload(parent, item.sha, await s.get(item.sha)))
    files.push({ ...item, id })
  }
  if (files.length !== ids.size) throw error()
  const data = Buffer.from(
    JSON.stringify(
      manifest.parse({ format: 1, project: key, rev, versions, files, originals, exports }),
    ),
  )
  if (data.length > 50000000) throw new Problem(413, 'История превышает 50 МБ')
  const name = 'byte-' + key + '-' + rev + '-' + digest(data) + '.json'
  const id =
    existing.find((x) => x.name === name && x.sha256Checksum === digest(data))?.id ??
    (await d.upload(parent, name, data))
  return { manifest: id, files: files.length, checksum: digest(data) }
}
export async function restore(s: Storage, d: Drive, parent: string, id: string) {
  await d.folder(parent)
  const bytes = await d.read(id, parent)
  if (!(await d.meta(id)).name.endsWith('-' + digest(bytes) + '.json')) throw error()
  const m = manifest.parse(JSON.parse(bytes.toString()))
  if (m.rev !== m.versions.length) throw error()
  const key = randomUUID()
  const ids = new Map<string, string>([[m.project, key]])
  const hashes = new Set(m.files.map((f) => f.sha))
  for (const item of m.exports)
    if (item.rev > m.rev || exportIds(item).some((h) => !hashes.has(h))) throw error()
  for (const x of m.originals) if (!hashes.has(x.image) || !hashes.has(x.original)) throw error()
  const needed = new Set(m.versions.flatMap(assets))
  for (const p of m.versions) {
    if (p.scope === 'general') throw error()
    for (const x of [
      ...p.pages,
      ...p.refs,
      ...p.facts,
      ...p.chats,
      ...p.chats.flatMap((c) => c.messages),
    ])
      if (!ids.has(x.id)) ids.set(x.id, randomUUID())
  }
  for (const f of m.files) {
    const data = await d.read(f.id, parent)
    if (digest(data) !== f.sha) throw error()
    if (needed.has(f.sha)) {
      if (f.mime !== 'image/png' || !data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
        throw error()
      needed.delete(f.sha)
    }
    if (f.mime === 'image/png') {
      const meta = await sharp(data, { limitInputPixels: 16000000 }).metadata()
      if (meta.format !== 'png' || (meta.pages ?? 1) > 1) throw error()
    }
    await s.put(data, f.mime)
  }
  if (needed.size) throw error()
  return transaction(s.db, async (tx) => {
    for (const x of m.originals)
      await tx.query('INSERT INTO studio_originals VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
        s.owner,
        x.image,
        x.original,
      ])
    for (const [i, p] of m.versions.entries()) {
      const body = project.parse(
        JSON.parse(
          JSON.stringify(p).replace(
            /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi,
            (x) => ids.get(x) ?? x,
          ),
        ),
      )
      if (!i)
        await tx.query('INSERT INTO studio_projects(id,owner_id,body) VALUES($1,$2,$3)', [
          key,
          s.owner,
          body,
        ])
      else await tx.query('UPDATE studio_projects SET rev=rev+1,body=$2 WHERE id=$1', [key, body])
    }
    for (const item of m.exports)
      await tx.query(
        "INSERT INTO studio_jobs(id,owner_id,project,rev,kind,status,payload,result) VALUES($1,$2,$3,$4,'build','done','{}',$5)",
        [randomUUID(), s.owner, key, item.rev, item.result],
      )
    return { project: key }
  })
}
export function driveRoutes(
  app: FastifyInstance,
  prefix: string,
  q: Queue,
  store: (owner: number) => Storage,
) {
  const db = q.db
  const execute: Handler = async (s, _, t, signal) => {
    const { drive } = await client(db, s.owner, signal)
    const folder = t.folder
    if (!folder) throw error()
    return t.kind === 'restore'
      ? restore(s, drive, folder, fileId.parse(t.manifest))
      : sync(s, drive, folder, t.project, t.rev)
  }
  q.handlers.sync = q.handlers.restore = execute
  app.post(prefix + '/connect', async (req) => {
    if (!(await connection(db, req.actor!.id, 'drive')).config.enabled)
      throw new NetworkError('disabled')
    const { client_id, redirect_uri } = credentials()
    const state = token()
    await db.query(
      "INSERT INTO studio_preferences(owner_id,oauth_state,expires) VALUES($1,$2,now()+interval '10 minutes') ON CONFLICT(owner_id) DO UPDATE SET oauth_state=$2,expires=excluded.expires",
      [req.actor!.id, digest(state + req.sessionDigest)],
    )
    return {
      url:
        'https://accounts.google.com/o/oauth2/v2/auth?' +
        new URLSearchParams({
          client_id,
          redirect_uri,
          state,
          scope: 'https://www.googleapis.com/auth/drive.file',
          access_type: 'offline',
          response_type: 'code',
          prompt: 'consent',
        }),
    }
  })
  app.post(prefix + '/exchange', async (req) => {
    const { code, state } = z
      .object({ code: z.string().max(4096), state: z.string().length(64) })
      .parse(req.body)
    const who = req.actor!.id
    if (
      !(
        await db.query(
          'UPDATE studio_preferences SET oauth_state=NULL WHERE owner_id=$1 AND oauth_state=$2 AND expires>now()',
          [who, digest(state + req.sessionDigest)],
        )
      ).rowCount
    )
      throw error()
    const { refresh_token } = await auth(await connection(db, who, 'drive'), {
      code,
      grant_type: 'authorization_code',
    })
    if (!refresh_token) throw error()
    await db.query('UPDATE studio_preferences SET drive_token=$2,folder=NULL WHERE owner_id=$1', [
      who,
      seal('drive' + who, refresh_token),
    ])
    return { ok: true }
  })
  app.post(prefix + '/disconnect', async (req) => {
    const who = req.actor!.id
    const row = (await db.query('SELECT drive_token FROM studio_preferences WHERE owner_id=$1', [who]))
      .rows[0]
    await db.query(
      'UPDATE studio_preferences SET drive_token=NULL,folder=NULL,oauth_state=NULL WHERE owner_id=$1',
      [who],
    )
    await db.query('UPDATE studio_projects SET sync=false WHERE owner_id=$1', [who])
    if (row?.drive_token) {
      const net = await connection(db, who, 'drive')
      try {
        await net.run(async () => {
          const r = await net.request('https://oauth2.googleapis.com/revoke', {
            method: 'POST',
            body: new URLSearchParams({ token: open('drive' + who, row.drive_token) }),
          })
          await r.body?.cancel()
        })
      } catch {
        throw new Problem(409, 'Ключ удалён локально. Отзовите доступ в Google.')
      }
    }
    return { ok: true }
  })
  app.post(prefix + '/drive', async (req) => {
    const who = req.actor!.id
    const { drive, folder } = await client(db, who, new AbortController().signal)
    const a = z
      .object({
        select: fileId.optional(),
        create: z.string().min(1).max(150).optional(),
        image: fileId.optional(),
        list: z.boolean().optional(),
      })
      .parse(req.body)
    if (a.list) return drive.list()
    if (!folder && !a.create && !a.select) throw error()
    if (a.image) {
      await drive.folder(folder)
      return { sha: await store(who).image(await drive.read(a.image, folder, 12 * 1024 ** 2)) }
    }
    if (a.create || a.select) {
      const selected =
        a.select ??
        (
          await drive.call('?fields=id', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: a.create, mimeType: folderMime }),
          })
        ).id
      await drive.folder(selected)
      await db.query('UPDATE studio_preferences SET folder=$2 WHERE owner_id=$1', [who, selected])
      return { folder: selected }
    }
    return drive.list(folder)
  })
}

export async function checkDrive(net: Connection) {
  const row = (
    await net.db.query('SELECT drive_token FROM studio_preferences WHERE owner_id=$1', [net.owner])
  ).rows[0]
  if (net.config.enabled && row?.drive_token) {
    const { drive } = await client(net.db, net.owner, new AbortController().signal)
    return net.run(async () => {
      const r = await net.request('https://www.googleapis.com/drive/v3/about?fields=kind', {
        headers: { Authorization: 'Bearer ' + drive.access },
      })
      if ((await r.json()).kind !== 'drive#about') throw new NetworkError('invalid')
      return 'Google Диск доступен. Авторизация проверена.'
    }, true)
  }
  return net.run(async () => {
    const r = await net.request('https://www.googleapis.com/discovery/v1/apis/drive/v3/rest', {}, true)
    if ((await r.json()).name !== 'drive') throw new NetworkError('invalid')
    return 'API Диска доступен. Доступ к аккаунту не проверялся.'
  }, true)
}
