import type { FastifyInstance } from 'fastify'
import { Problem } from './config.ts'

// Одна приёмка за раз до разбора тела. Остальные маршруты не принимают бинарные данные.
export function uploads(app: FastifyInstance) {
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
    if (active) throw new Problem(429, 'Дождитесь окончания загрузки')
    active = true
    reply.raw.once('close', () => {
      active = false
    })
  })
}
declare module 'fastify' {
  interface FastifyContextConfig {
    upload?: 'application/pdf' | 'application/zip' | 'application/step'
  }
}
