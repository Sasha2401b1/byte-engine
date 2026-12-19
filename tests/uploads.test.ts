import { request } from 'node:http'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, pdf } from './helpers.ts'

test('Обрыв POST, отказ при нехватке места и повторная загрузка', async (t) => {
  const ctx = await setup(t)
  const headers = { ...(await ctx.login()), 'content-type': 'application/pdf' }
  const url = (await ctx.listen()) + '/admin2401/pdf'
  const interrupted = request(url, { method: 'POST', headers: { ...headers, 'content-length': 100000 } })
  interrupted.on('error', () => {})
  interrupted.write('%PDF-')
  await delay(150)
  const send = (status: number) => ctx.request('/admin2401/pdf', 'POST', pdf(), headers, status)
  await send(429)
  interrupted.destroy()
  await once(interrupted, 'close').catch(() => {})
  await delay(100)
  const mock = t.mock.method(fs, 'statfs', async () => ({ bavail: 1, bsize: 4096 }))
  try {
    syncBuiltinESMExports()
    await send(507)
    assert.deepEqual(await fs.readdir(ctx.storage), [])
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
  }
  await send(200)
  assert.equal((await fs.readdir(ctx.storage)).length, 1)
})
