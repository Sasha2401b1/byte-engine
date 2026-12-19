import { ZipFile } from 'yazl'
import sharp from 'sharp'
import { buffer } from 'node:stream/consumers'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

export async function makeArchive(fault = '') {
  const zip = new ZipFile()
  const output = buffer(zip.outputStream)
  for (let p = 1; p <= 2; p++) {
    const art = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540">
 <rect width="960" height="540" fill="${p === 1 ? '#10265c' : '#172a46'}"/>
 <circle cx="640" cy="248" r="205" fill="${p === 1 ? '#7cdada' : '#ffb44f'}"/>
 <ellipse cx="640" cy="248" rx="300" ry="55" transform="rotate(-25 640 248)" stroke="white" fill="none" stroke-width="9"/>
 <circle cx="250" cy="160" r="20" fill="#ffb44f"/><circle cx="370" cy="100" r="5" fill="#fff"/>
 <text x="60" y="350" fill="white" font-size="54" font-family="sans-serif" font-weight="bold">ОРБИТА</text>
 <text x="60" y="410" fill="white" font-size="30" font-family="sans-serif">Страница ${p}</text></svg>`)
    for (let n = 0; n < 12; n++) {
      if (fault === 'missing' && p === 2 && n === 9) continue
      const tile = await sharp(art)
        .extract({ left: (n % 4) * 240, top: Math.floor(n / 4) * 180, width: 240, height: 180 })
        .webp()
        .toBuffer()
      const path = 'pages/00' + p + '/' + String(n + 1).padStart(2, '0') + '.webp'
      zip.addBuffer(fault === 'invalid' && n === 0 ? Buffer.from('bad') : tile, path)
      if (fault === 'duplicate' && p === 1 && n === 0) zip.addBuffer(tile, path)
    }
  }
  if (fault === 'extra') zip.addBuffer(Buffer.from('invalid'), 'pages/001/other.exe')
  zip.end()
  return output
}
if (import.meta.main)
  await writeFile(resolve(process.argv[2] ?? 'comic.zip'), await makeArchive(process.argv[3]), {
    flag: 'wx',
  })
