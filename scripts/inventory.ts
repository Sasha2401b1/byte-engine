import { createHash } from 'node:crypto'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { z } from 'zod'

// Инструмент намеренно не импортирует БД и не имеет режима записи.
if (process.argv.length !== 4 || process.argv[2] !== '--dry-run')
  throw Error('Укажите --dry-run /путь/к/копии')
const root = await realpath(process.argv[3])
async function local(path: string) {
  const target = await realpath(join(root, path))
  if (!target.startsWith(root + sep)) throw Error('Выход за границы копии')
  return target
}
const download = z.object({
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z
    .number()
    .int()
    .positive()
    .max(128 * 1024 ** 2),
})
const item = z.object({
  id: z.string(),
  entry: z.string(),
  kind: z.string(),
  grade: z.number(),
  subject: z.string(),
  downloads: z.array(download).optional(),
})
const catalog = z.object({ items: z.array(item.extend({ variants: z.array(item).optional() })) })
const { items } = catalog.parse(
  JSON.parse(await readFile(await local('collection/catalog.json'), 'utf8')),
)
const html = await readFile(await local('index.html'), 'utf8')
const homeIds = Array.from(html.matchAll(/<article\b[^>]*\bdata-id="([^"]+)"/g), (x) => x[1])
const home = new Set(homeIds)
const failures: string[] = []
if (home.size !== homeIds.length || home.size !== items.length || items.some((x) => !home.has(x.id)))
  failures.push('Различия карточек HTML и JSON')
const all = items.flatMap((x) => [x, ...(x.variants ?? [])])
const ids = new Set<string>()
const verified = new Map<string, number>()
const links = new Set<string>()
for (const card of all) {
  if (ids.has(card.id)) failures.push('Дубль ' + card.id)
  ids.add(card.id)
  try {
    await local(card.entry)
  } catch {
    failures.push('Нет страницы ' + card.id)
  }
  for (const file of card.downloads ?? []) {
    const sha = file.sha256
    links.add(card.id + ':' + sha)
    if (verified.get(sha) === file.bytes) continue
    try {
      const path = await local('lessons/files/' + sha.slice(0, 20) + '.bin')
      if ((await stat(path)).size > 128 * 1024 ** 2) throw Error()
      const data = gunzipSync(await readFile(path), { maxOutputLength: file.bytes })
      if (
        data.length !== file.bytes ||
        data.subarray(0, 5).toString() !== '%PDF-' ||
        createHash('sha256').update(data).digest('hex') !== sha
      )
        throw Error()
      verified.set(sha, file.bytes)
    } catch {
      failures.push('Не подтверждён PDF ' + card.id + ' ' + sha)
    }
  }
}
const pdf = items.filter((c) => c.downloads?.length)
const referenced = new Set(
  all.flatMap((c) => (c.downloads ?? []).map((d) => d.sha256.slice(0, 20) + '.bin')),
)
const other = (await readdir(await local('lessons/files'))).filter(
  (f) => f.endsWith('.bin') && !referenced.has(f),
)
console.log(
  JSON.stringify(
    {
      dryRun: true,
      cards: items.length,
      htmlCards: home.size,
      cardsWithPDF: pdf.length,
      comics: items.filter((x) => x.kind === 'c').length,
      variants: all.length - items.length,
      firstFileHashes: new Set(pdf.map((c) => c.downloads![0].sha256)).size,
      multiple: pdf.filter((x) => x.downloads!.length > 1).length,
      mainLinks: pdf.reduce((sum, c) => sum + c.downloads!.length, 0),
      plannedLinks: links.size,
      verifiedFiles: verified.size,
      verifiedBytes: [...verified.values()].reduce((a, b) => a + b, 0),
      other,
      failures,
    },
    null,
    2,
  ),
)
if (failures.length) process.exitCode = 1
