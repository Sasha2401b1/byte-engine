import { statfs } from 'node:fs/promises'
import type { FastifyInstance } from 'fastify'
import { Problem } from './config.ts'

// Одна приёмка за раз до разбора тела. Остальные маршруты не принимают бинарные данные.
export function uploads(app: FastifyInstance, root: string) {
  let active = false
  app.addHook('onRequest', async (req, reply) => {
    const mime = req.headers['content-type']?.split(';')[0].trim().toLowerCase()
    const expected = req.routeOptions.config.upload
    if (!expected) {
      if (mime === 'application/step' || mime === 'application/pdf' || mime === 'application/zip')
        throw new Problem(415, 'Недопустимый формат запроса')
      return
    }
    if (mime !== expected) throw new Problem(415, 'Недопустимый тип файла')
    const disk = await statfs(root)
    const reserve = expected === 'application/zip' ? 128 : 32
    if (disk.bavail * disk.bsize < reserve * 1024 ** 2)
      throw new Problem(507, 'Недостаточно места для загрузки')
    if (active) throw new Problem(429, 'Дождитесь окончания загрузки')
    active = true
    reply.raw.once('close', () => {
      active = false
    })
  })
}
declare module 'fastify' {
  interface FastifyContextConfig {
    upload?: 'application/pdf' | 'application/zip' | 'application/step' | 'application/octet-stream'
  }
}
