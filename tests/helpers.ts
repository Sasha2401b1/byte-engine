import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect, migrate } from '../src/core/database.ts'
import { build } from '../src/core/app.ts'
import { createOwner } from '../src/auth/password.ts'
import { settings } from '../src/core/config.ts'
import type { TestContext } from 'node:test'
import pg from 'pg'

export function pdf(text = 'Materials for class 7') {
  const stream = 'BT /F1 14 Tf 50 700 Td (' + text + ') Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ]
  let src = '%PDF-1.4\n'
  let xref = 'xref\n0 6\n0000000000 65535 f \n'
  for (const [i, obj] of objects.entries()) {
    xref += String(src.length).padStart(10, '0') + ' 00000 n \n'
    src += i + 1 + ' 0 obj\n' + obj + '\nendobj\n'
  }
  return Buffer.from(
    src + xref + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + src.length + '\n%%EOF\n',
  )
}
export async function setup(t: TestContext, browser = false) {
  assert.match(process.env.PGDATABASE ?? '', /_test$/, 'Нужна отдельная БД *_test')
  assert.match(process.env.PGHOST ?? '', /^(127\.0\.0\.1$|localhost$|\/)/, 'Только локальная БД')
  const storage = await mkdtemp(join(tmpdir(), 'byte-'))
  const schema = 'test_' + randomUUID().replaceAll('-', '')
  const root = connect()
  await root.query('CREATE SCHEMA ' + schema)
  const pool = () => new pg.Pool({ options: '-c search_path=' + schema })
  let db = pool()
  const config = {
    ...settings(),
    storage,
    log: false,
    secure: !browser,
    theme: 'byte-znaniy',
    legacy: undefined,
  }
  let app = await build(config, db)
  t.after(async () => {
    await app.close()
    await root.query('DROP SCHEMA ' + schema + ' CASCADE')
    await root.end()
    await rm(storage, { recursive: true })
  })
  await migrate(db)
  await migrate(db)
  const owner = { login: 'editor', password: randomUUID() }
  await createOwner(db, owner.login, owner.password)
  await assert.rejects(createOwner(db, 'second', randomUUID()), { code: '23505' })
  async function restart(theme = 'byte-znaniy') {
    await app.close()
    db = pool()
    app = await build({ ...config, theme }, db)
  }
  async function request(
    url: string,
    method: any = 'GET',
    payload?: any,
    headers: Record<string, string> = {},
    status = 200,
  ) {
    const result = await app.inject({ url, method, payload, headers })
    assert.equal(result.statusCode, status, method + ' ' + url + ' ' + result.body.slice(0, 100))
    return result
  }
  async function login() {
    const page = await request('/admin2401/login')
    const nonce = page.cookies[0]
    const data = { cookie: nonce.name + '=' + nonce.value, 'x-csrf-token': nonce.value }
    await request('/admin2401/login', 'POST', owner, {}, 403)
    await request('/admin2401/login', 'POST', { ...owner, password: 'incorrect' }, data, 401)
    const auth = await request('/admin2401/login', 'POST', owner, data)
    const session = auth.cookies.find((x) => x.name === '__Host-byte')!
    assert.ok(session.secure && session.httpOnly && session.sameSite === 'Strict')
    const cookie = session.name + '=' + session.value
    const panel = await request('/admin2401', 'GET', undefined, { cookie })
    return { cookie, 'x-csrf-token': panel.body.match(/name="csrf" content="(.*?)"/)![1] }
  }
  return {
    storage,
    request,
    login,
    restart,
    listen: () => app.listen({ host: '127.0.0.1', port: 0 }),
    get db() {
      return db
    },
    owner,
  }
}
export const fields = {
  title: 'Кодирование',
  grade: 7,
  lesson: 3,
  date: '2026-12-19',
  description: 'Системы счисления',
  language: 'ru',
  subject: 'it',
  kind: 'n',
  status: 'draft',
}
