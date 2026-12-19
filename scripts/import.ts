import { randomUUID } from 'node:crypto'
import { mkdir, realpath, writeFile, readFile, rename, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { PoolClient } from 'pg'
import { connect, transaction } from '../src/core/database.ts'
import { settings } from '../src/core/config.ts'
import { Source, schema, hash, type Item } from './source.ts'
import { verifyStore } from './store.ts'

const [mode, path] = process.argv.slice(2)
if (!['analyze', 'check', 'import', 'verify'].includes(mode))
  throw Error('analyze|check|import|verify /путь')
const write = mode === 'import'
if (write || mode === 'verify') {
  if (!/^\w+_test$/.test(process.env.PGDATABASE ?? '') || !/^\//.test(process.env.PGHOST ?? ''))
    throw Error('Только локальная БД *_test через Unix-сокет')
}
const source = new Source(await realpath(path))
const paths = await source.paths()
const catalog = schema.parse(JSON.parse((await source.get('collection/catalog.json')).toString()))
const rows = catalog.items.flatMap((c) => [
  { c: c as Item, parent: null as string | null },
  ...(c.variants ?? []).map((v) => ({ c: v, parent: c.id })),
])
const html = (await source.get('index.html')).toString()
const order = Array.from(html.matchAll(/<article\b[^>]*\bdata-id="([^"]+)"/g), (m) => m[1])
if (
  order.length !== catalog.items.length ||
  catalog.items.some((x) => !order.includes(x.id)) ||
  new Set(rows.map((x) => x.c.id)).size !== rows.length
)
  throw Error('Расхождение идентификаторов')
const pdf = catalog.items.filter((x) => x.downloads?.length)
const links = rows.flatMap((x) => x.c.downloads ?? [])
const report = {
  cards: order.length,
  pdf: pdf.length,
  multiple: pdf.filter((c) => c.downloads!.length > 1).length,
  variants: rows.length - order.length,
  comics: order.length - pdf.length,
  unique: new Set(links.map((l) => l.sha256)).size,
  links: links.length,
  step: rows.flatMap((x) => x.c.attachments ?? []).length,
  inserted: 0,
  conflicts: [] as string[],
}
const root = write || mode === 'verify' ? settings().storage : ''
const db = root ? connect() : null
const deep = mode === 'check' || write
const known = new Map<string, string>()
const resourcePaths = paths.filter((p) =>
  /^(comics\/|lessons\/[\w-]+\.html$|assets\/(videos\.css|kompas-vilka\.jpg|comics\.js|logos\/byte-blue\/web\/header-dark\.svg)$)/.test(
    p,
  ),
)
const manifest = new Map<string, string>()
if (deep && resourcePaths.length) {
  for (const p of resourcePaths) manifest.set(p, hash(await source.get(p)))
  // Только проверенная редакция читалок. Любые изменения требуют отдельной проверки.
  if (
    hash(JSON.stringify([...manifest])) !==
    '26d7aa99cb48811b6e9c391bc939fe8b27fb764b168cbd546e0417f1871b6cca'
  )
    throw Error('Неизвестная редакция ресурсов серии и видео')
}
async function store(
  tx: PoolClient | undefined,
  sha: string,
  format: string,
  bytes: number,
  pages: number,
  data?: Buffer,
) {
  if (tx && known.has(sha)) return known.get(sha)!
  let id = randomUUID() as string
  if (tx) {
    const row = await tx.query(
      'INSERT INTO files(id,sha256,format,bytes,pages) VALUES($1,$2,$3,$4,$5) ON CONFLICT(sha256) DO UPDATE SET sha256=excluded.sha256 RETURNING id',
      [id, sha, format, bytes, pages],
    )
    if (row.rows[0].id === id && data) {
      await writeFile(join(root, id + '.part'), data, { flag: 'wx', mode: 0o600 })
      await rename(join(root, id + '.part'), join(root, id))
    }
    id = row.rows[0].id
  }
  if (tx) known.set(sha, id)
  return id
}
async function resources(tx: PoolClient | undefined, owner: string | null, files: string[]) {
  for (const p of files) {
    const b = await source.get(p),
      sha = hash(b)
    if (sha !== manifest.get(p)) throw Error(p)
    if (!tx) continue
    const prev = await tx.query(
      'SELECT sha256 FROM resources WHERE path=$1 AND owner_id IS NOT DISTINCT FROM $2',
      [p, owner],
    )
    if (prev.rowCount) {
      if (prev.rows[0].sha256 !== sha) throw Error(p)
      continue
    }
    const dest = join(root, 'resources', sha)
    await mkdir(join(root, 'resources'), { recursive: true })
    try {
      await writeFile(dest, b, { flag: 'wx', mode: 0o600 })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || hash(await readFile(dest)) !== sha) throw e
    }
    await tx.query('INSERT INTO resources VALUES($1,$2,$3,$4)', [owner, p, sha, b.length])
    if (/(\.mp4|videos.html|video.js)$/.test(p))
      await tx.query('INSERT INTO videos VALUES($1,$2) ON CONFLICT DO NOTHING', [
        p,
        {
          sha,
          bytes: b.length,
          links: p.endsWith('.html')
            ? Array.from(b.toString().matchAll(/href="([^"]+)"/g), (m) => m[1])
            : [],
        },
      ])
  }
}
async function reader(c: Item, tx?: PoolClient) {
  const series = c.format === 'series-reader'
  const bundle = series
    ? resourcePaths.filter((p) => p.startsWith(c.entry.replace(/index.html$/, '')))
    : []
  if (series && !bundle.includes(c.entry)) throw Error(c.entry)
  const tiles = []
  if (!series) for await (const tile of source.tiles(c)) tiles.push(tile)
  const sha = hash(
    JSON.stringify(series ? bundle.map((p) => [p, manifest.get(p)]) : tiles.map((t) => hash(t.b))),
  )
  const size = series
    ? (await Promise.all(bundle.map(async (p) => (await source.get(p)).length))).reduce(
        (a, b) => a + b,
        0,
      )
    : tiles.reduce((s, t) => s + t.b.length, 0)
  const id = await store(tx, sha, 'comic', size, c.pages)
  if (!tx || !(await tx.query('INSERT INTO comics VALUES($1) ON CONFLICT DO NOTHING', [id])).rowCount)
    return id
  if (series) await resources(tx, id, bundle)
  else await mkdir(join(root, id), { mode: 0o700 })
  for (let n = 1; n <= c.pages; n++) {
    const [w, h] = c.dimensions?.[n - 1] ?? [1920, 1080]
    await tx.query('INSERT INTO comic_pages VALUES($1,$2,$3,$4)', [id, n, w, h])
    for (const t of tiles.filter((t) => t.page === n)) {
      await writeFile(join(root, id, n + '-' + t.position + '.webp'), t.b, { flag: 'wx' })
      await tx.query('INSERT INTO fragments VALUES($1,$2,$3,$4)', [id, n, t.position, t.b.length])
      await tx.query('INSERT INTO tile_checksums VALUES($1,$2,$3,$4)', [id, n, t.position, hash(t.b)])
    }
  }
  return id
}
async function run(tx?: PoolClient) {
  if (write && tx) {
    const fs = await statfs(root)
    if (fs.bavail * fs.bsize < 1024 ** 3) throw Error('Свободно менее 1 ГиБ')
    await tx.query('SELECT pg_advisory_xact_lock(394191)')
    for (const [key, name] of Object.entries(catalog.subjects))
      await tx.query('INSERT INTO subjects VALUES($1,$2) ON CONFLICT DO NOTHING', [key, name])
    for (const [key, name] of Object.entries(catalog.kinds))
      await tx.query('INSERT INTO material_types VALUES($1,$2) ON CONFLICT DO NOTHING', [key, name])
    await resources(
      tx,
      null,
      resourcePaths.filter((p) => !p.startsWith('comics/') || p.startsWith('comics/reader/')),
    )
  }
  for (const { c, parent } of rows) {
    const entry = await source.get(c.entry)
    const digest = hash(JSON.stringify([parent, c, order.indexOf(parent ?? c.id)]))
    const old = (
      await tx?.query(
        'SELECT revision,digest FROM materials LEFT JOIN imports ON material_id=id WHERE id=$1',
        [c.id],
      )
    )?.rows[0]
    if (old && (old.revision !== 1 || old.digest !== digest)) report.conflicts.push(c.id)
    if (mode === 'verify' && !old) throw Error('Нет ' + c.id)
    const add = write && !old ? tx : undefined
    const files = []
    for (const d of [...(c.downloads ?? []), ...(c.attachments ?? [])]) {
      const step = c.attachments?.includes(d),
        bin = 'lessons/files/' + d.sha256.slice(0, 20) + '.bin'
      source.used.add(bin)
      if (!step) source.used.add(d.path)
      if (!deep) continue
      const b = step
        ? await source.get(bin)
        : gunzipSync(await source.get(bin), { maxOutputLength: d.bytes })
      if (step && typeof d.filename === 'string') {
        const original = 'materials/' + d.filename
        if (hash(await source.get(original)) !== d.sha256) throw Error(original)
      }
      if (
        b.length !== d.bytes ||
        hash(b) !== d.sha256 ||
        !b.toString('ascii', 0, 32).startsWith(step ? 'ISO-10303-21' : '%PDF-')
      )
        throw Error(d.path)
      if (!step && paths.includes(d.path) && hash(await source.get(d.path)) !== d.sha256)
        throw Error(d.path)
      const id = await store(add, d.sha256, step ? 'step' : 'pdf', b.length, d.pages ?? 1, b)
      files.push({
        id,
        label: d.caption,
        paths: step ? [bin, 'materials/' + d.filename] : [d.path, bin],
      })
    }
    const view =
      deep && ['tiled-html-v1', 'series-reader'].includes(c.format) ? await reader(c, add) : null
    if (c.kind === 'c' && view) files.unshift({ id: view, label: '', paths: [] })
    if (deep && !files.length) throw Error(c.id)
    if (!add) {
      if (deep)
        await pageContent(
          c,
          entry.toString(),
          write && old?.digest === digest && old.revision === 1 ? tx : undefined,
        )
      continue
    }
    await add.query(
      "INSERT INTO materials(id,title,description,language,kind,file_id,status,published_at,parent,sort_index) VALUES($1,$2,$3,'ru',$4,$5,'published',now(),$6,$7)",
      [
        c.id,
        c.title,
        c.summary ?? String(c.topic ?? ''),
        c.kind,
        files[0].id,
        parent,
        order.indexOf(parent ?? c.id),
      ],
    )
    await add.query('INSERT INTO imports VALUES($1,$2,$3,$4,$5,$6)', [
      c.id,
      c.entry,
      digest,
      c,
      files[0].id,
      view,
    ])
    await pageContent(c, entry.toString(), add)
    for (const [i, f] of files.entries()) {
      await add.query('INSERT INTO attachments VALUES($1,$2,$3,$4)', [c.id, i + 1, f.id, f.label])
      for (const p of f.paths)
        await add.query('INSERT INTO source_links VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
          p,
          c.id,
          f.id,
        ])
    }
    const [start, end = start] = c.lessonNumber.split('–').map(Number)
    if (end < start || end - start > 99) throw Error(c.id)
    for (let n = start; n <= end; n++) {
      const l = await add.query(
        'INSERT INTO lessons(subject,grade,number,lesson_date,section) VALUES($1,$2,$3,$4,$5) ON CONFLICT(subject,grade,number,lesson_date,section) DO UPDATE SET grade=excluded.grade RETURNING id',
        [c.subject, c.grade, n, c.lessonDate, c.classLabel?.split('-')[1] ?? ''],
      )
      await add.query('INSERT INTO lesson_materials VALUES($1,$2,$3)', [
        l.rows[0].id,
        c.id,
        n - start + 1,
      ])
    }
    report.inserted++
  }
  if (tx)
    for (const r of (await tx.query('SELECT material_id FROM imports')).rows)
      if (!rows.some((x) => x.c.id === r.material_id)) report.conflicts.push(r.material_id)
}
try {
  if (db) {
    await mkdir(root, { recursive: true, mode: 0o700 })
    await transaction(db, run)
    await verifyStore(db, root)
  } else await run()
  console.log(JSON.stringify(report))
  if (deep) console.log(JSON.stringify({ unrecognized: paths.filter((p) => !source.used.has(p)) }))
  if (report.conflicts.length) process.exitCode = 2
} finally {
  await db?.end()
}

async function pageContent(c: Item, html: string, tx?: PoolClient) {
  if (c.format === 'series-reader') {
    const dir = c.entry.slice(0, -10)
    const book = resourcePaths.find((p) => p.startsWith(dir) && p.endsWith('/book.js'))
    let pages
    if (book) {
      const bytes = await source.get(book)
      if (hash(bytes) !== manifest.get(book)) throw Error(book)
      const json = bytes.toString().match(/const BOOK = (\[[\s\S]*?\]);/)?.[1]
      if (!json) throw Error(book)
      pages = JSON.parse(json)
      if (pages.length !== c.pages + 1) throw Error(book)
    }
    for (let n = 1; n <= c.pages; n++) {
      const page = book ? pages[n] : { resource: dir + 'pages/' + String(n).padStart(2, '0') + '.json' }
      if (!book && !manifest.has(page.resource)) throw Error(page.resource)
      if (tx)
        await tx.query('INSERT INTO reading_pages VALUES($1,$2,NULL,$3) ON CONFLICT DO NOTHING', [
          c.id,
          n,
          page,
        ])
    }
  } else if (c.textMode) {
    for (const section of html.matchAll(
      /<section\b[^>]*data-page="(\d+)"[^>]*>([\s\S]*?)<\/section>/g,
    )) {
      const raw = section[2].match(/<div class="transcript">([\s\S]*?)<\/div>/)?.[1]
      if (!raw) continue
      const text = raw
        .replace(/<\/(h2|p)>/g, '\n')
        .replace(/<[^>]*>/g, '')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"')
        .replaceAll('&amp;', '&')
        .trim()
      if (tx)
        await tx.query('INSERT INTO reading_pages VALUES($1,$2,$3,NULL) ON CONFLICT DO NOTHING', [
          c.id,
          Number(section[1]),
          text,
        ])
    }
  }
}
