import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { TOTP } from 'otpauth'
import { setup } from './helpers.ts'
import { education } from '../src/users/education.ts'
const base = '/admin2401'
async function lab(t: import('node:test').TestContext) {
  const ctx = await setup(t)
  const path = ctx.storage + '-key'
  await writeFile(path, randomBytes(32).toString('hex'), { mode: 0o600 })
  const before = process.env.BYTE_KEYS
  process.env.BYTE_KEYS = path
  t.after(async () => {
    if (before) process.env.BYTE_KEYS = before
    else delete process.env.BYTE_KEYS
    await (await import('node:fs/promises')).unlink(path)
  })
  const auth = await ctx.login()
  const call = (op: string, p: unknown, status = 200, h = auth) =>
    ctx.request(base + '/account/' + op, 'POST', p, h, status)
  const nonce = (await ctx.request(base + '/login')).cookies[0]
  const guest = (op: string, p: unknown, status = 200) =>
    ctx.request(
      base + '/' + op,
      'POST',
      p,
      { cookie: nonce.name + '=' + nonce.value, 'x-csrf-token': nonce.value },
      status,
    )
  const login = async (p: unknown) => {
    const s = (await guest('login', p)).cookies.find((c) => c.name === '__Host-byte')!
    const cookie = s.name + '=' + s.value
    const page = await ctx.request(base, 'GET', undefined, { cookie })
    return { cookie, 'x-csrf-token': page.body.match(/name="csrf" content="(.*?)"/)![1] }
  }
  return { ...ctx, call, auth, guest, sign: login }
}
test('Регистрация, подтверждение, права, отзыв, блокировка, смена пароля', async (t) => {
  const { call, guest, sign, request, db, auth } = await lab(t)
  const student = { login: 'school', password: randomUUID(), surname: 'Тестовик', group: '7А' }
  await guest('register', student, 403)
  await call('site', {
    registration: true,
    maintenance: false,
    message: 'Проверка',
    retention: 60,
    analytics: { ya: '', ga: '', yandex: false, google: false },
  })
  await guest('register', { ...student, roles: ['Owner'] }, 400)
  await guest('register', student)
  await guest('login', student, 401)
  assert.ok(!(await db.query('SELECT payload FROM profiles')).rows[0].payload.includes(student.surname))
  const { users } = (await request(base + '/account?section=users', 'GET', undefined, auth)).json()
  assert.equal(users[0].surname, student.surname)
  const id = users[0].id
  await call('approve', { id })
  const h = await sign(student)
  for (const path of [
    '',
    '/openai',
    '/network',
    '/network/list',
    '/openai/config',
    '/models',
    '/list',
    '/jobs/' + randomUUID(),
    '/file/' + 'a'.repeat(64),
  ])
    await request(base + '/studio' + path, 'GET', undefined, h, 403)
  for (const path of [
    '/openai/config',
    '/openai/disable',
    '/network/openai',
    '/network/drive/check',
    '/network/xai/resume',
    '/save',
    '/jobs',
    '/publish',
    '/context',
    '/prefs',
  ])
    await request(base + '/studio' + path, 'POST', {}, h, 403)
  await call('rights', { id }, 403, h)
  await call('invite', { id: 1 }, 403)
  await call('block', { id: 1 }, 403)
  await assert.rejects(db.query('DELETE FROM accounts WHERE id=1'))
  await request(base + '/materials', 'GET', undefined, h, 403)
  await call('block', { id })
  await request(base + '/account', 'GET', undefined, h, 401)
  await guest('login', student, 401)
  await call('unblock', { id })
  const next = await sign(student)
  await call('password', { current: student.password, password: randomUUID() }, 200, next)
  await request(base + '/account', 'GET', undefined, next, 401)
  await call('rights', {
    id,
    roles: ['Teacher', 'Administrator'],
    permissions: ['users'],
    classes: [{ group: '7А', subject: 'Музыка' }],
  })
  const teacher = { id, roles: ['Teacher'], permissions: [] }
  const record = { site: 1, group: '7А', subject: 'Музыка', teacher: id }
  assert.ok(await education(db, teacher, 'plan', record))
  for (const delta of [{ site: 2 }, { teacher: 77 }, { group: '8А' }, { subject: 'Алгебра' }])
    assert.ok(!(await education(db, teacher, 'plan', { ...record, ...delta })))
})
test('CSV, дубликаты, одноразовое приглашение, истечение и удаление', async (t) => {
  const { call, guest, db, sign, request } = await lab(t)
  const csv = 'login,name\nalpha,Альфа\nbeta,Бета'
  assert.equal((await call('preview', { csv: csv + '\nbeta,Бета' })).json().preview[2].duplicate, true)
  await call('import', { csv: csv + '\nbeta,Бета' }, 409)
  const { links } = (await call('import', { csv })).json()
  await call('import', { csv }, 409)
  const password = randomUUID(),
    key = links[0].key
  await guest('recover', { key, password })
  await guest('recover', { key, password }, 403)
  const user = await sign({ login: 'alpha', password })
  const fresh = (await call('invite', { id: 2 })).json().links[0].key
  await guest('recover', { key: fresh, password: randomUUID() })
  await request(base + '/account', 'GET', undefined, user, 401)
  await db.query('UPDATE invitations SET expires_at=now()')
  await guest('recover', { key: links[1].key, password }, 403)
  await call('archive', { id: 2 })
  await call('erase', { id: 2 })
})
test('TOTP только после подтверждения, повторный код, резерв и отключение', async (t) => {
  const { call, owner, guest, sign, db } = await lab(t)
  const current = owner.password
  const { secret, image } = (await call('begin', { current })).json()
  assert.ok(image.startsWith('data:image/'))
  assert.equal((await db.query('SELECT secret FROM accounts')).rows[0].secret, null)
  const code = new TOTP({ secret }).generate()
  const { codes } = (await call('confirm', { current, code })).json()
  await guest('login', owner, 401)
  await guest('login', { ...owner, code }, 401)
  const h = await sign({ ...owner, code: codes[0] })
  await guest('login', { ...owner, code: codes[0] }, 401)
  await call('disable', { current }, 403, h)
  await call('disable', { current, code: codes[1] }, 200, h)
  assert.equal((await db.query('SELECT secret FROM accounts')).rows[0].secret, null)
})
test('Администратор управляет только учениками, ротация и очистка', async (t) => {
  const { call, guest, sign, request, db, auth } = await lab(t)
  const password = randomUUID()
  for (const login of ['manager', 'tutor', 'student']) {
    const { links } = (await call('create', { login, name: 'Тест' })).json()
    await guest('recover', { key: links[0].key, password })
  }
  await call('rights', { id: 2, roles: ['Administrator'], permissions: ['users'], classes: [] })
  await call('rights', { id: 3, roles: ['Teacher'], permissions: [], classes: [] })
  const h = await sign({ login: 'manager', password })
  await call('invite', { id: 3 }, 403, h)
  await call('invite', { id: 1 }, 403, h)
  await call('rights', { id: 4 }, 403, h)
  await request(base + '/statistics', 'GET', undefined, h, 403)
  await call('block', { id: 4 }, 200, h)
  const users = async (headers: typeof auth) =>
    (await request(base + '/account?section=users', 'GET', undefined, headers)).json().users
  assert.deepEqual(
    (await users(h)).map((u: any) => u.id),
    [4],
  )
  const { rotate, prune } = await import('../src/users/maintenance.ts')
  const path = process.env.BYTE_KEYS!
  const key = randomBytes(32).toString('hex')
  await writeFile(path, key + '\n' + (await (await import('node:fs/promises')).readFile(path, 'utf8')))
  await rotate(db)
  await writeFile(path, key)
  assert.equal((await users(auth))[0].name, 'Тест')
  await db.query("INSERT INTO events(stamp,action) VALUES(now()-interval '1 year','old')")
  await prune(db, 30)
  assert.equal((await db.query("SELECT FROM events WHERE action='old'")).rowCount, 0)
})
