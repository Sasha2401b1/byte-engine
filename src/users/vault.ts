import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { Problem } from '../core/config.ts'
function keys() {
  const path = process.env.BYTE_KEYS
  if (!path || statSync(path).mode & 0o077) throw new Problem(503, 'Проверьте закрытый файл BYTE_KEYS')
  return readFileSync(path, 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      if (!/^[a-f0-9]{64}$/i.test(line)) throw Error('BYTE_KEYS')
      return Buffer.from(line, 'hex')
    })
}
export function seal(context: string, value: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', keys()[0], iv)
  cipher.setAAD(Buffer.from(context))
  return Buffer.concat([iv, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString(
    'base64',
  )
}
export function open(context: string, value: string) {
  const data = Buffer.from(value, 'base64')
  for (const key of keys()) {
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
    decipher.setAAD(Buffer.from(context))
    decipher.setAuthTag(data.subarray(-16))
    try {
      return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString()
    } catch {}
  }
  throw Error('Нет подходящего ключа')
}
