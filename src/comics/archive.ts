import { fromBufferPromise } from 'yauzl'
import { crc32 } from 'node:zlib'
import { buffer } from 'node:stream/consumers'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { Problem } from '../core/config.ts'

const MiB = 1024 ** 2
export const ZIP_LIMIT = 32 * MiB
const MAX_PAGES = 64
type Tile = { width: number; height: number; bytes: number }
export type Page = { number: number; width: number; height: number; tiles: Tile[] }

function invalid(reason: string): never {
  throw new Problem(400, reason)
}
async function decode(data: Buffer, path: string): Promise<Tile> {
  if (
    data.toString('ascii', 0, 4) !== 'RIFF' ||
    data.toString('ascii', 8, 12) !== 'WEBP' ||
    data.readUInt32LE(4) !== data.length - 8
  )
    invalid('Нужны фрагменты WebP')
  const image = sharp(data, { limitInputPixels: 1024 * 1024, failOn: 'warning' })
  const meta = await image.metadata()
  if (meta.format !== 'webp' || (meta.pages ?? 1) !== 1 || meta.width > 1024 || meta.height > 1024)
    invalid('Недопустимый размер или анимация WebP')
  // Выдаём только вновь закодированные пиксели без вложенных данных архива.
  const clean = await image.webp({ lossless: true, effort: 1 }).toBuffer()
  if (clean.length > 2 * MiB) invalid('Слишком большой фрагмент после обработки')
  await writeFile(path, clean, { flag: 'wx', mode: 0o600 })
  return { width: meta.width, height: meta.height, bytes: clean.length }
}
export async function unpack(data: Buffer, dir: string): Promise<Page[]> {
  try {
    if (data.length > ZIP_LIMIT || data.readUInt32LE(0) !== 0x04034b50)
      invalid('Нужен ZIP с каталогом pages')
    const zip = await fromBufferPromise(data, {
      lazyEntries: true,
      strictFileNames: true,
      validateEntrySizes: true,
    })
    if (zip.entryCount > MAX_PAGES * 13 + 1) invalid('Слишком много записей в ZIP')
    const files = new Map<string, Tile>()
    const seen = new Set<string>()
    let maxPage = 0,
      total = 0,
      stored = 0,
      pixels = 0
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName
      const type = (entry.externalFileAttributes >>> 16) & 0xf000
      const directory = name.endsWith('/')
      if (
        seen.has(name) ||
        entry.isEncrypted() ||
        ![0, 8].includes(entry.compressionMethod) ||
        (type && type !== (directory ? 0x4000 : 0x8000))
      )
        invalid('Недопустимая или повторная запись ZIP')
      seen.add(name)
      if (directory && /^pages\/(?:\d{3}\/)?$/.test(name) && !entry.uncompressedSize) {
        if (name !== 'pages/' && (+name.slice(6, 9) < 1 || +name.slice(6, 9) > MAX_PAGES))
          invalid('Неверный номер страницы')
        maxPage = Math.max(maxPage, Number(name.slice(6, 9)))
        continue
      }
      const match = name.match(/^pages\/(\d{3})\/(0[1-9]|1[0-2])\.webp$/)
      if (!match || +match[1] < 1 || +match[1] > MAX_PAGES)
        invalid('Ожидается pages/001/01.webp и страницы 001–064')
      const page = +match[1],
        position = +match[2]
      maxPage = Math.max(maxPage, page)
      total += entry.uncompressedSize
      if (entry.uncompressedSize > MiB || total > 64 * MiB) invalid('Превышен размер распаковки')
      const bytes = await buffer(await zip.openReadStreamPromise(entry))
      if (bytes.length !== entry.uncompressedSize || crc32(bytes) !== entry.crc32)
        invalid('Повреждён фрагмент ZIP')
      const key = page + '-' + position
      const tile = await decode(bytes, join(dir, key + '.webp'))
      pixels += tile.width * tile.height
      stored += tile.bytes
      if (stored > 96 * MiB || pixels > 120_000_000) invalid('Превышен объём страниц комикса')
      files.set(key, tile)
    }
    zip.close()
    if (!maxPage) invalid('Архив не содержит страниц')
    const pages: Page[] = []
    for (let number = 1; number <= maxPage; number++) {
      const tiles = Array.from(
        { length: 12 },
        (_, i) =>
          files.get(number + '-' + (i + 1)) ??
          invalid('Неполная страница ' + number + ', нужен фрагмент ' + (i + 1)),
      )
      for (const [i, tile] of tiles.entries()) {
        if (
          tile.width !== tiles[i % 4].width ||
          tile.height !== tiles[i - (i % 4)].height ||
          Math.abs(tile.width - tiles[0].width) > 1 ||
          Math.abs(tile.height - tiles[0].height) > 1
        )
          invalid('Размеры фрагментов не соответствуют сетке 4 × 3')
      }
      const width = tiles.slice(0, 4).reduce((sum, t) => sum + t.width, 0)
      const height = tiles[0].height + tiles[4].height + tiles[8].height
      pages.push({ number, width, height, tiles })
    }
    return pages
  } catch (e) {
    if (e instanceof Problem) throw e
    if (['ENOSPC', 'EACCES', 'EIO'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
    invalid('Повреждён ZIP или фрагмент WebP')
  }
}
