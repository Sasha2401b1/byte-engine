import { readdir, statfs, lstat, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Pool } from 'pg'
import { hash } from './source.ts'
import { settings } from '../src/core/config.ts'
import { connect } from '../src/core/database.ts'
export async function verifyStore(db: Pool, root: string, clean = false) {
  const expected = new Map<string, string>()
  for (const r of (
    await db.query(`SELECT id::text path,sha256 FROM files WHERE format!='comic'
 UNION ALL SELECT 'studio/'||owner_id||'/'||sha,sha FROM studio_files
 UNION ALL SELECT 'resources/'||sha256,sha256 FROM resources
 UNION ALL SELECT f.comic_id||'/'||f.page||'-'||f.position||'.webp',t.sha256 FROM fragments f LEFT JOIN tile_checksums t USING(comic_id,page,position)`)
  ).rows)
    expected.set(r.path, r.sha256)
  const errors: string[] = [],
    extra: string[] = [],
    duplicate: string[] = [],
    sums = new Map<string, string>()
  let bytes = 0
  for (const path of await readdir(root, { recursive: true })) {
    const file = join(root, path),
      s = await lstat(file)
    if (s.isDirectory()) continue
    if (!s.isFile()) {
      errors.push(path)
      continue
    }
    if (clean && /^[0-9a-f-]{36}\.part$/.test(path) && Date.now() - s.mtimeMs > 86400000) {
      await unlink(file)
      continue
    }
    bytes += s.size
    const sha = hash(await readFile(file))
    if (sums.has(sha)) duplicate.push(path + ' = ' + sums.get(sha))
    sums.set(sha, path)
    if (!expected.has(path)) extra.push(path)
    else if ((expected.get(path) && expected.get(path) !== sha) || !s.size) errors.push(path)
    expected.delete(path)
  }
  const unlinked = (
    await db.query(
      'SELECT id FROM files WHERE NOT EXISTS(SELECT FROM attachments WHERE file_id=id) AND NOT EXISTS(SELECT FROM imports WHERE reader=id)',
    )
  ).rows
  const fs = await statfs(root)
  console.log(
    JSON.stringify({
      bytes,
      free: fs.bavail * fs.bsize,
      extra,
      duplicate,
      unlinked,
      errors,
      missing: [...expected.keys()],
    }),
  )
  if (errors.length || expected.size) throw Error('Нарушена целостность хранилища')
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = connect()
  try {
    await verifyStore(db, settings().storage, process.argv[2] === '--clean-temp')
  } finally {
    await db.end()
  }
}
