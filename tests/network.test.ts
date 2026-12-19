import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { setup } from './helpers.ts'
import { connection, publicIP, httpReason, reasonFor, NetworkError } from '../src/network/client.ts'

const base = '/admin2401/studio/'
const cfg = { enabled: true, profile: 'system', connect: 4, response: 25, retries: 1 }

test('Диагностика сети и адреса назначения', () => {
  for (const [code, expected] of Object.entries({
    EAI_AGAIN: 'dns',
    ENOTFOUND: 'dns',
    ECONNRESET: 'tcp',
    ECONNREFUSED: 'tcp',
    CERT_HAS_EXPIRED: 'tls',
    ERR_TLS_CERT_ALTNAME_INVALID: 'tls',
    UND_ERR_CONNECT_TIMEOUT: 'timeout',
    EADDRNOTAVAIL: 'profile',
  }))
    assert.equal(reasonFor({ cause: { code } }), expected)
  for (const [status, body, expected] of [
    [401, '', 'auth'],
    [403, '', 'permission'],
    [403, 'unsupported_country_region_territory', 'region'],
    [429, 'insufficient_quota', 'credits'],
    [429, '', 'rate'],
    [503, '', 'server'],
    [302, '', 'blocked'],
  ] as const)
    assert.equal(httpReason(status, body), expected)
  for (const address of [
    '127.0.0.1',
    '169.254.169.254',
    '10.1.1.1',
    '192.168.3.2',
    '::1',
    '::ffff:127.0.0.1',
    'fe80::1',
    'fc00::1',
    '0.0.0.0',
  ])
    assert.equal(publicIP(address), false, address)
  assert.equal(publicIP('1.1.1.1'), true)
})

test('Профили, отказ OpenAI, независимый Диск, история без секретов и восстановление', async (t) => {
  const ctx = await setup(t),
    h = await ctx.login()
  const old = { ...process.env }
  const secret = randomUUID()
  process.env.OPENAI_API_KEY = secret
  process.env.BYTE_NETWORK_PROFILES = JSON.stringify({
    openai: { local: '127.0.0.1', missing: '192.0.2.77' },
  })
  t.after(() => {
    for (const key of ['BYTE_NETWORK_PROFILES', 'OPENAI_API_KEY'])
      if (old[key] === undefined) delete process.env[key]
      else process.env[key] = old[key]
  })
  const post = async (path: string, data: object = {}, status = 200) =>
    (await ctx.request(base + 'network/' + path, 'POST', data, h, status)).json()
  const list = async () => (await ctx.request(base + 'network/list', 'GET', undefined, h)).json().items
  await ctx.request(base + 'network', 'GET', undefined, {}, 401)
  await ctx.request(base + 'network/drive/check', 'POST', {}, { cookie: h.cookie }, 403)
  await post('openai', { ...cfg, profile: 'local' })
  await post('drive', { ...cfg, retries: 0, response: 60 })
  await post('drive', { ...cfg, profile: 'local' }, 502)
  await post('openai', { ...cfg, url: 'http://localhost' }, 400)
  await post('openai', { ...cfg, retries: 99 }, 400)
  const net = await connection(ctx.db, 1, 'openai')
  for (const url of [
    'http://api.openai.com/v1/models',
    'https://api.openai.com.invalid',
    'https://api.openai.com@localhost/',
    'https://api.openai.com:8080/',
    'https://www.googleapis.com/',
  ])
    await assert.rejects(net.request(url), NetworkError)
  let offline = true,
    requests = 0
  const dispatchers = new Set()
  t.mock.method(
    globalThis,
    'fetch',
    async (url: string, init: RequestInit & { dispatcher: unknown }) => {
      assert.equal(init.redirect, 'manual')
      assert.ok(init.dispatcher)
      dispatchers.add(init.dispatcher)
      if (url.includes('googleapis.com')) {
        assert.equal(new Headers(init.headers).get('authorization'), null)
        return Response.json({ name: 'drive' })
      }
      assert.equal(url, 'https://api.openai.com/v1/models')
      requests++
      if (offline) throw Object.assign(Error(secret), { cause: { code: 'ENOTFOUND' } })
      return Response.json({ data: [] })
    },
  )
  await post('openai/check', {}, 502)
  assert.equal(requests, 2)
  await post('drive/check')
  const state = await list()
  assert.equal(state[0].failure, 'dns')
  assert.equal(state[1].config.response, 60)
  assert.ok(state[1].succeeded)
  assert.equal(dispatchers.size >= 2, true)
  assert.ok(!JSON.stringify(state).includes(secret))
  assert.ok(!JSON.stringify(state).includes('127.0.0.1'))
  await ctx.request('/')
  await ctx.request('/admin2401', 'GET', undefined, h)
  await ctx.request(base.slice(0, -1), 'GET', undefined, h)
  offline = false
  await post('openai/check')
  const restored = (await list())[0]
  assert.ok(restored.succeeded)
  assert.equal(restored.failure, null)
  assert.equal(restored.errors[0].reason, 'dns')
  assert.ok(restored.latency >= 0)
  await post('openai', { ...cfg, profile: 'missing' })
  await post('openai/check', {}, 502)
  assert.equal(requests, 3)
  await ctx.restart()
  assert.equal((await list())[0].config.profile, 'missing')
  assert.equal((await list())[0].failure, 'profile')
})

test('Обрыв платного POST не вызывает повтор. После перезапуска продолжается только неотправленная часть', async (t) => {
  const ctx = await setup(t),
    h = await ctx.login()
  const old = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = randomUUID()
  t.after(() => {
    if (old === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = old
  })
  let paid = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/models')) return Response.json({ data: [] })
    assert.equal(init.method, 'POST')
    paid++
    if (paid === 1) throw Object.assign(Error(), { cause: { code: 'ECONNRESET' } })
    return new Response(
      'data: {"type":"response.completed","response":{"model":"gpt-test","usage":{"total_tokens":10}}}\n\n',
    )
  })
  const post = async (path: string, data: object = {}, status = 200) =>
    (await ctx.request(base + path, 'POST', data, h, status)).json()
  await post('openai/config', { enabled: true, run: 1, issue: 3, month: 3 })
  await post('network/openai', { ...cfg, retries: 3 })
  const p = await post('save', {
    body: {
      name: 'Книга',
      subject: 'it',
      grade: 5,
      series: 'Тест',
      story: 'Путь',
      number: 1,
      pages: [{ id: randomUUID() }],
    },
  })
  const task = {
    project: p.id,
    rev: 1,
    id: randomUUID(),
    kind: 'chat',
    model: 'gpt-test',
    prompt: 'Тест',
    reserve: 1,
  }
  const { signature } = await post('context', task)
  const tasks = [
    { ...task, signature },
    { ...task, id: randomUUID(), signature },
  ]
  // Оба задания становятся доступны исполнителю в одной транзакции.
  await ctx.db.query(
    `INSERT INTO studio_jobs(id,owner_id,project,rev,kind,payload,reserved,created)
 VALUES($1,1,$2,1,'chat',$3,1,now()),($4,1,$2,1,'chat',$5,1,now()+interval '1 second')`,
    [task.id, p.id, tasks[0], tasks[1].id, tasks[1]],
  )
  async function waitFor(status: string) {
    for (let i = 0; i < 80; i++) {
      const rows = (await ctx.db.query('SELECT status FROM studio_jobs ORDER BY created')).rows
      if (rows[0].status === 'unknown' && rows[1].status === status) return
      await delay(50)
    }
    assert.fail('Ожидалось ' + status)
  }
  await waitFor('held')
  await ctx.restart()
  await post('network/openai/resume', {}, 409)
  await post('network/openai/check')
  await post('network/openai/resume')
  await waitFor('done')
  assert.equal(paid, 2)
  assert.equal(
    (await ctx.db.query('SELECT status FROM studio_jobs WHERE id=$1', [task.id])).rows[0].status,
    'unknown',
  )
})

test('Диспетчер привязывает адрес профиля, сохраняет TLS и распознаёт ошибку сертификата без внешнего соединения', async (t) => {
  const tls = (await import('node:tls')).default
  const { Socket } = await import('node:net')
  const ctx = await setup(t)
  const net = await connection(ctx.db, 1, 'drive')
  const old = process.env.BYTE_NETWORK_PROFILES
  process.env.BYTE_NETWORK_PROFILES = JSON.stringify({ drive: { test: '127.0.0.1' } })
  t.after(() => {
    if (old === undefined) delete process.env.BYTE_NETWORK_PROFILES
    else process.env.BYTE_NETWORK_PROFILES = old
  })
  net.config.profile = 'test'
  const start = t.mock.method(tls, 'connect', (options: import('node:tls').ConnectionOptions) => {
    const socket = new Socket()
    process.nextTick(() => socket.destroy(Object.assign(Error('mock'), { code: 'CERT_HAS_EXPIRED' })))
    return socket
  })
  await assert.rejects(net.request('https://www.googleapis.com/drive/v3/about'), { reason: 'tls' })
  assert.equal(start.mock.calls.length, 1)
  const options = start.mock.calls[0].arguments[0] as unknown as import('node:tls').ConnectionOptions & {
    localAddress?: string
  }
  assert.equal(options.rejectUnauthorized, true)
  assert.equal(options.localAddress, '127.0.0.1')
  assert.equal(options.servername, 'www.googleapis.com')
  assert.equal(typeof options.lookup, 'function')
})

test('Авторизация Диска, раздельные ключи xAI и отказ OAuth без повторения POST', async (t) => {
  const ctx = await setup(t),
    h = await ctx.login()
  const { writeFile } = await import('node:fs/promises')
  const { randomBytes } = await import('node:crypto')
  const { seal } = await import('../src/users/vault.ts')
  const env = {
    BYTE_KEYS: ctx.storage + '/mock-key',
    GOOGLE_CLIENT_ID: randomUUID(),
    GOOGLE_CLIENT_SECRET: randomUUID(),
    GOOGLE_REDIRECT_URI: 'https://example.invalid/callback',
    XAI_API_KEY: randomUUID(),
  }
  const old = { ...process.env }
  await writeFile(env.BYTE_KEYS, randomBytes(32).toString('hex'), { mode: 0o600 })
  Object.assign(process.env, env)
  t.after(() => {
    for (const key of Object.keys(env))
      if (old[key] === undefined) delete process.env[key]
      else process.env[key] = old[key]
  })
  const token = randomUUID(),
    access = randomUUID()
  await ctx.db.query('INSERT INTO studio_preferences(owner_id,drive_token,folder) VALUES(1,$1,$2)', [
    seal('drive1', token),
    'folder-id',
  ])
  const post = async (path: string, data: object = {}, status = 200) =>
    (await ctx.request(base + path, 'POST', data, h, status)).json()
  let oauth = 0,
    broken = false
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const auth = new Headers(init.headers).get('authorization')
    if (url.endsWith('/token')) {
      oauth++
      assert.equal(init.method, 'POST')
      assert.equal(auth, null)
      assert.equal((init.body as URLSearchParams).get('refresh_token'), token)
      if (broken) return Response.json({ error: 'invalid_grant', description: token }, { status: 400 })
      return Response.json({ access_token: access })
    }
    if (url.startsWith('https://api.x.ai/')) {
      assert.equal(auth, 'Bearer ' + env.XAI_API_KEY)
      return Response.json({ data: [] })
    }
    assert.equal(auth, 'Bearer ' + access)
    if (url.includes('/about?')) return Response.json({ kind: 'drive#about' })
    if (url.includes('/files/folder-id'))
      return Response.json({
        mimeType: 'application/vnd.google-apps.folder',
        shared: false,
        ownedByMe: true,
        capabilities: { canAddChildren: true },
      })
    return Response.json({ files: [] })
  })
  await post('network/drive', { ...cfg, retries: 3 })
  await post('network/drive/check')
  assert.deepEqual(await post('drive'), [])
  broken = true
  await post('network/drive/check', {}, 502)
  assert.equal(oauth, 3)
  await post('network/xai', cfg)
  await post('network/xai/check')
  const raw = (await ctx.request(base + 'network/list', 'GET', undefined, h)).body
  const states = JSON.parse(raw).items
  assert.equal(states[1].failure, 'auth')
  assert.ok(states[2].succeeded)
  for (const key of [token, access, env.GOOGLE_CLIENT_SECRET, env.XAI_API_KEY])
    assert.ok(!raw.includes(key))
})
