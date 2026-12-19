// Запуск из корня каждой собранной версии в отдельном процессе на закрытой копии.
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
assert.match(process.env.PGDATABASE ?? '', /_test$/)
assert.match(process.env.PGHOST ?? '', /^\//)
const { build } = await import(pathToFileURL(resolve('dist/core/app.js')).href)
const app = await build()
const url = await app.listen({ host: '127.0.0.1', port: 0 })
const paths = [
  '/',
  '/collection/5-it-info.html?download=1',
  '/comics-reader/5-it-train',
  '/comics-reader/5-it-train/1/1.webp',
]
let peak = 0
async function sample(i) {
  const start = performance.now()
  const r = await fetch(url + paths[i % 4])
  assert.equal(r.status, 200)
  assert.ok((await r.arrayBuffer()).byteLength)
  peak = Math.max(peak, process.memoryUsage.rss())
  return performance.now() - start
}
try {
  for (let i = 0; i < 40; i++) await sample(i)
  const times = []
  for (let i = 0; i < 400; i++) times.push(await sample(i))
  times.sort((a, b) => a - b)
  console.log({ p50: times[199], p95: times[379], peakMiB: peak / 1048576 })
} finally {
  await app.close()
}
