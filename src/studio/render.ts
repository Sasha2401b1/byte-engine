import sharp from 'sharp'
import { ZipFile } from 'yazl'
import { buffer } from 'node:stream/consumers'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, writeFile, statfs } from 'node:fs/promises'
import type { Storage, Page, Project } from './model.ts'
import { Problem } from '../core/config.ts'
import { importComic } from '../comics/importer.ts'

const W = 1200,
  H = 900
const white = { create: { width: W, height: H, channels: 3 as const, background: '#ffffff' } }
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
export async function render(store: Storage, page: Page) {
  const base = page.art ? sharp(await store.get(page.art)).resize(W, H, { fit: 'fill' }) : sharp(white)
  let current = await base.flatten({ background: '#fff' }).png().toBuffer()
  for (const l of page.layers) {
    const { x, y, w, h, size, font, color } = l
    const shape =
      l.type === 'bubble'
        ? '<ellipse cx="' +
          w / 2 +
          '" cy="' +
          h / 2 +
          '" rx="' +
          w / 2 +
          '" ry="' +
          h / 2 +
          '" fill="white" stroke="' +
          color +
          '" stroke-width="3"/>'
        : l.type === 'tail'
          ? '<polygon points="0,0 ' +
            w +
            ',0 0,' +
            h +
            '" fill="white" stroke="' +
            color +
            '" stroke-width="3"/>'
          : l.type === 'frame' || l.type === 'caption'
            ? '<rect width="' +
              w +
              '" height="' +
              h +
              '" fill="' +
              (l.type === 'frame' ? 'none' : '#fff4c4') +
              '" stroke="' +
              color +
              '" stroke-width="4"/>'
            : ''
    const picture =
      l.type === 'picture' && l.image
        ? '<image width="' +
          w +
          '" height="' +
          h +
          '" xlink:href="data:image/png;base64,' +
          (await store.get(l.image)).toString('base64') +
          '"/>'
        : ''
    const lines = l.text.split('\n')
    const first =
      l.type === 'bubble' ? Math.max(size, h / 2 + size * 0.34 - (lines.length - 1) * size * 0.6) : size
    const labels = lines
      .map(
        (line, i) =>
          '<text x="' +
          w / 2 +
          '" y="' +
          (first + i * size * 1.2) +
          '" font-size="' +
          size +
          '" font-family="' +
          font +
          '" text-anchor="middle" fill="' +
          color +
          '">' +
          escape(line) +
          '</text>',
      )
      .join('')
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1200" height="900"><g transform="translate(' +
      x +
      ' ' +
      y +
      ')">' +
      shape +
      picture +
      labels +
      '</g></svg>'
    current = await sharp(current)
      .composite([{ input: Buffer.from(svg) }])
      .png()
      .toBuffer()
  }
  return current
}
// Альфа маски задаёт область правки. Вне неё копируем исходные байты RGB без пересжатия.
export async function composite(original: Buffer, variant: Buffer, mask: Buffer) {
  const raw = (b: Buffer) =>
    sharp(b).resize(W, H, { fit: 'fill' }).ensureAlpha().toColourspace('srgb').raw().toBuffer()
  const [a, b, m] = await Promise.all([raw(original), raw(variant), raw(mask)])
  for (let i = 0; i < a.length; i += 4)
    if (m[i + 3])
      for (let j = 0; j < 4; j++)
        a[i + j] = Math.round((a[i + j] * (255 - m[i + 3]) + b[i + j] * m[i + 3]) / 255)
  return sharp(a, { raw: { width: W, height: H, channels: 4 } })
    .png()
    .toBuffer()
}

function pdf(images: Buffer[]) {
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')],
    offsets = [0]
  const push = (s: string) => parts.push(Buffer.from(s))
  const length = () => parts.reduce((s, b) => s + b.length, 0)
  function obj(s: string, data?: Buffer) {
    offsets.push(length())
    push(offsets.length - 1 + ' 0 obj\n<< ' + s)
    if (data) {
      push(' /Length ' + data.length + ' >>\nstream\n')
      parts.push(data)
      push('\nendstream')
    } else push(' >>')
    push('\nendobj\n')
  }
  obj('/Type /Catalog /Pages 2 0 R')
  obj(
    '/Type /Pages /Count ' +
      images.length +
      ' /Kids [' +
      images.map((_, i) => 3 + 3 * i + ' 0 R').join(' ') +
      ']',
  )
  for (const [i, image] of images.entries()) {
    obj(
      '/Type /Page /Parent 2 0 R /MediaBox [0 0 800 600] /Resources << /XObject << /Art ' +
        (4 + i * 3) +
        ' 0 R >> >> /Contents ' +
        (5 + i * 3) +
        ' 0 R',
    )
    obj(
      '/Type /XObject /Subtype /Image /Width 1200 /Height 900 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',
      image,
    )
    obj('', Buffer.from('q 800 0 0 600 0 0 cm /Art Do Q'))
  }
  const start = length()
  push('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n')
  for (const n of offsets.slice(1)) push(String(n).padStart(10, '0') + ' 00000 n \n')
  push('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n')
  return Buffer.concat(parts)
}
export async function assemble(store: Storage, root: string, p: Project, signal: AbortSignal) {
  if (!p.pages.length || p.pages.some((page) => !page.approved))
    throw new Problem(409, 'Утвердите каждую страницу')
  const disk = await statfs(root)
  if (disk.bavail * disk.bsize < 512 * 1024 ** 2)
    throw new Problem(507, 'Нужно 512 МиБ свободного места')
  const temp = await mkdtemp(join(root, 'build-'))
  try {
    const zip = new ZipFile(),
      png: string[] = [],
      jpg: Buffer[] = []
    const output = buffer(zip.outputStream)
    for (const [i, page] of p.pages.entries()) {
      signal.throwIfAborted()
      const data = await render(store, page)
      png.push(await store.put(data))
      jpg.push(await sharp(data).jpeg({ quality: 93 }).toBuffer())
      await writeFile(join(temp, i + '.png'), data)
      for (let k = 0; k < 12; k++) {
        const tile = await sharp(data)
          .extract({ left: (k % 4) * 300, top: Math.floor(k / 4) * 300, width: 300, height: 300 })
          .webp({ quality: 88 })
          .toBuffer()
        zip.addBuffer(
          tile,
          'pages/' + String(i + 1).padStart(3, '0') + '/' + String(k + 1).padStart(2, '0') + '.webp',
          { compress: false, mtime: new Date('2000-01-01T00:00:00Z') },
        )
      }
    }
    zip.end()
    const archive = await output
    if (archive.length > 32 * 1024 ** 2) throw new Problem(413, 'ZIP превышает 32 МиБ')
    const movie = join(temp, 'book.mp4')
    await promisify(execFile)(
      'ffmpeg',
      [
        '-v',
        'error',
        '-framerate',
        '1/3',
        '-i',
        join(temp, '%d.png'),
        '-an',
        '-vf',
        'fps=12,format=yuv420p',
        '-threads',
        '1',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-movflags',
        '+faststart',
        movie,
      ],
      { signal, timeout: 300000 },
    )
    const exports = {
      png,
      pdf: await store.put(pdf(jpg), 'application/pdf'),
      zip: await store.put(archive, 'application/zip'),
      mp4: await store.put(await readFile(movie), 'video/mp4'),
    }
    const { fileId } = await importComic(store.db, root, archive)
    return { ...exports, fileId }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
