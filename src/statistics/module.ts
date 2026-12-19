import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { owner, requireRight } from '../auth/access.ts'
import type { Module, Services } from '../core/module.ts'
import { Problem } from '../core/config.ts'
declare module 'fastify' {
  interface FastifyRequest {
    metric?: { kind: string; id: string }
  }
}
function target(req: FastifyRequest, res: FastifyReply) {
  if (
    req.method !== 'GET' ||
    res.statusCode !== 200 ||
    req.headers.range ||
    owner(req.actor) ||
    !res.raw.writableEnded ||
    /bot|crawl|spider|slurp|preview|headless/i.test(req.headers['user-agent'] ?? '')
  )
    return
  if (req.metric) return req.metric
  const path = req.routeOptions.url
  if (path === '/' || path === '/index.html') return { kind: 'page', id: '' }
  const { id } = req.params as { id: string }
  if (
    (path === '/collection/:id.html' || path === '/attachment/:id/:n') &&
    String(res.getHeader('content-type')).startsWith('application/pdf')
  )
    return {
      kind: String(res.getHeader('content-disposition')).startsWith('attachment') ? 'download' : 'pdf',
      id,
    }
}
const periods = {
  today: ['d', 'd'],
  yesterday: ['d-1', 'd-1'],
  week: ['d-6', 'd'],
  month: ['d-29', 'd'],
  current: ['m', 'd'],
  previous: ["(m-interval '1 month')::date", 'm-1'],
  custom: ['$1::date', '$2::date'],
}
export class Statistics implements Module {
  async register(app: FastifyInstance, { db, config }: Services) {
    const pending = new Map<string, { day: string; kind: string; material: string; hits: number }>()
    const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' })
    let cleanup = 0,
      busy: Promise<void> | undefined
    async function write() {
      const rows = Array.from(pending.values())
      pending.clear()
      try {
        await db.query(
          `INSERT INTO daily_statistics(site,day,kind,material,hits)
 SELECT 1,day,kind,material,hits FROM jsonb_to_recordset($1::jsonb) AS batch(day date,kind text,material text,hits bigint)
 ORDER BY day,kind,material
 ON CONFLICT(site,day,kind,material) DO UPDATE SET hits=daily_statistics.hits+excluded.hits`,
          [JSON.stringify(rows)],
        )
        if (Date.now() > cleanup) {
          cleanup = Date.now() + 3600000
          await db.query(
            "DELETE FROM daily_statistics d USING sites s WHERE d.site=s.id AND d.day<=(now() AT TIME ZONE 'Europe/Moscow')::date-s.retention",
          )
        }
      } catch {
        app.log.warn({ groups: rows.length }, 'Не удалось сохранить статистику')
      }
    }
    async function flush() {
      if (busy) await busy
      if (!busy && pending.size)
        busy = write().finally(() => {
          busy = undefined
        })
      await busy
    }
    const timer = setInterval(() => {
      if (!busy && pending.size) void flush()
    }, 100)
    timer.unref()
    app.addHook('onClose', async () => {
      clearInterval(timer)
      await flush()
    })
    app.addHook('onResponse', async (req, res) => {
      const hit = target(req, res)
      if (!hit) return
      const day = calendar.format(new Date())
      const key = [day, hit.kind, hit.id].join(':')
      const row = pending.get(key)
      if (row) row.hits++
      else if (pending.size < 1024) pending.set(key, { day, kind: hit.kind, material: hit.id, hits: 1 })
      else app.log.warn('Достигнут лимит групп статистики')
    })
    app.get(config.base + '/statistics', async (req, reply) => {
      requireRight(req.actor!, 'statistics')
      await flush()
      const q = z
        .object({
          period: z
            .enum(['today', 'yesterday', 'week', 'month', 'current', 'previous', 'custom'])
            .default('week'),
          from: z.iso.date().optional(),
          to: z.iso.date().optional(),
          csv: z.literal('1').optional(),
        })
        .parse(req.query)
      if (q.period === 'custom' && (!q.from || !q.to || q.to < q.from))
        throw new Problem(400, 'Проверьте даты')
      const [start, end] = periods[q.period]
      const rows = (
        await db.query(
          `WITH calendar AS (SELECT (now() AT TIME ZONE 'Europe/Moscow')::date d), bounds AS (SELECT d,date_trunc('month',d)::date m FROM calendar)
 SELECT to_char(day,'YYYY-MM-DD') AS day,kind_code,material,hits::int,coalesce(title,material) title,subject,grade
 FROM (SELECT day,kind kind_code,material,hits FROM daily_statistics,bounds WHERE site=1 AND day BETWEEN ${start} AND ${end}) a
 LEFT JOIN materials t ON t.id=material AND t.site_id=1
 LEFT JOIN LATERAL (SELECT s.name subject,l.grade::text||l.section grade FROM lesson_materials lm JOIN lessons l ON l.id=lm.lesson_id JOIN subjects s ON s.id=l.subject WHERE lm.material_id=t.id ORDER BY lm.position LIMIT 1) info ON true ORDER BY day,hits DESC`,
          q.period === 'custom' ? [q.from, q.to] : [],
        )
      ).rows
      if (!q.csv) return rows
      const quote = (v: unknown) =>
        '"' +
        String(v ?? '')
          .replace(/^[\s]*[=+@-]/, "'$&")
          .replaceAll('"', '""') +
        '"'
      return reply
        .type('text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="statistics.csv"')
        .send(
          '\uFEFFДата,Событие,Материал,Количество,Название,Предмет,Класс\r\n' +
            rows.map((r) => Object.values(r).map(quote).join(',')).join('\r\n'),
        )
    })
  }
}
