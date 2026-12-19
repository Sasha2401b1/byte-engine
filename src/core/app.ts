import { Comics } from '../comics/module.ts'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import rate from '@fastify/rate-limit'
import serve from '@fastify/static'
import { mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { ZodError } from 'zod'
import { connect } from './database.ts'
import { settings, Problem } from './config.ts'
import { Views } from './views.ts'
import { Auth } from '../auth/module.ts'
import { Publishing } from '../publishing/module.ts'
import type { Module } from './module.ts'
export async function build(config = settings(), db = connect()) {
  const app = Fastify({
    logger: config.log,
    logController: new Fastify.LogController({ disableRequestLogging: true }),
    bodyLimit: 65536,
    trustProxy: config.secure ? '127.0.0.1' : false,
    requestTimeout: 120000,
  })
  app.addHook('onClose', async () => db.end())
  await mkdir(config.storage, { recursive: true, mode: 0o700 })
  const views = new Views(config.theme),
    admin = new Views('admin')
  const services = { views, admin, config, db }
  app.addHook('onRequest', async (req, res) => {
    res
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'same-origin')
      .header('X-Frame-Options', 'SAMEORIGIN')
      .header(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'; object-src 'none'",
      )
  })
  app.addHook('onResponse', async (req, res) =>
    req.log.info(
      { route: req.routeOptions.url, status: res.statusCode, ms: Math.round(res.elapsedTime) },
      'Ответ',
    ),
  )
  app.setErrorHandler((err, req, res) => {
    const code = err instanceof ZodError ? 400 : ((err as { statusCode?: number }).statusCode ?? 500)
    if (code >= 500)
      req.log.error(
        { code: (err as { code?: string }).code, route: req.routeOptions.url },
        'Сбой запроса',
      )
    const error =
      err instanceof Problem
        ? err.message
        : code === 413
          ? 'Файл слишком большой'
          : code === 429
            ? 'Слишком много попыток. Подождите минуту'
            : code >= 500
              ? 'Ошибка сервера'
              : 'Проверьте формат и заполнение полей'
    res.code(code).send({ error })
  })
  await app.register(cookie)
  await app.register(rate, { global: false })
  await app.register(serve, { root: resolve(admin.root, 'public'), prefix: '/panel/' })
  if (existsSync(resolve(views.root, 'public')))
    await app.register(serve, { root: resolve(views.root, 'public'), prefix: '/', decorateReply: false })
  if (config.legacy) {
    for (const name of ['videos.css', 'kompas-vilka.jpg', 'comics.js'])
      app.get('/assets/' + name, (_, reply) => reply.sendFile('assets/' + name, config.legacy!))
    for (const dir of ['collection', 'lessons', 'media', 'comics']) {
      await app.register(serve, {
        root: resolve(config.legacy, dir),
        prefix: '/' + dir + '/',
        decorateReply: false,
        allowedPath: (path) =>
          /\.(?:html|css|js|json|svg|jpe?g|png|webp|woff2?|bin|mp4|webm|vtt|ico)$/i.test(path),
      })
    }
  }
  const modules: Module[] = [new Auth(), new Publishing(), new Comics()]
  for (const mod of modules) await mod.register(app, services)
  return app
}
