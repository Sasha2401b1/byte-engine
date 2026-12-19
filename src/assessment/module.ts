import type { FastifyInstance } from 'fastify'
import type { Services } from '../core/module.ts'
import { transaction } from '../core/database.ts'
import { actor, owner, type Actor } from '../auth/access.ts'
import { id, editable, loads, requireAccess } from '../education/school.ts'
import { renderPDF } from '../education/print.ts'
import { z } from 'zod'
import type { PoolClient } from 'pg'
import { readFile } from 'node:fs/promises'
import ejs from 'ejs'
import katex from 'katex'
import { teacher, read, list, configure, save, state } from './store.ts'
import { catalogue, modes, profiles, tools, question, check, learner } from './model.ts'
import { generate, assemble, permute, work, grade } from './builder.ts'
import { transfer, exportItems, table, csv } from './transfer.ts'

async function context(c: PoolClient, a: Actor) {
  const admin = owner(a)
  const rows = (
    await c.query(
      'SELECT id,subject,label,name,school,subgroup FROM (' +
        loads +
        ") x WHERE state<>'archive' AND ($1 OR permitted AND (teacher=$2 OR $2=ANY(editors))) ORDER BY name,label",
      [admin, a.id],
    )
  ).rows
  return {
    admin,
    account: a.id,
    loads: rows,
    tools,
    catalogue,
    modes,
    profiles,
    config: (await c.query('SELECT * FROM bank_tools')).rows,
    subjects: admin ? (await c.query('SELECT id,name FROM subjects ORDER BY name')).rows : [],
  }
}
async function action(c: PoolClient, a: Actor, input: unknown) {
  teacher(a)
  const d = z
    .object({ op: z.string(), id: id.optional(), rev: id.optional() })
    .passthrough()
    .parse(input)
  switch (d.op) {
    case 'context':
      return context(c, a)
    case 'list':
      return list(c, a, d)
    case 'save':
      return save(c, a, d)
    case 'configure':
      return configure(c, a, d)
    case 'generate':
      return generate(d.settings)
    case 'assemble':
      return assemble(c, a, d)
    case 'grade':
      return grade(work.parse(d.data), z.number().parse(d.points))
    case 'import':
      return transfer(c, a, d)
    case 'samples': {
      const rows = table(z.string().max(500000).parse(d.text), d.tsv ? '\t' : ';')
      if (rows[0]?.[0] === 'Ввод') rows.shift()
      check(rows.length && rows.length <= 200, 'Требуется от 1 до 200 тестов')
      return rows.map(([input, output, visibility = 'скрытый', weight = '1', ...rest], i) => {
        check(
          output !== undefined &&
            !rest.length &&
            ['открытый', 'скрытый'].includes(visibility) &&
            weight.trim() &&
            +weight >= 0 &&
            +weight <= 1000,
          'Проверьте строку ' + (i + 1),
        )
        return { input, output, open: visibility === 'открытый', weight: +weight, source: 'table' }
      })
    }
    case 'lessons':
      return (await editable(c, a, id.parse(d.load))).lessons.map(
        (r: { number: number; title: string }) => ({ number: r.number, title: r.title }),
      )
    case 'get': {
      const b = await read(c, a, id.parse(d.id), d.rev)
      return {
        ...b,
        history: b.mine
          ? (
              await c.query(
                'SELECT rev,stamp,state,editor FROM bank_versions WHERE item=$1 ORDER BY rev DESC LIMIT 100',
                [d.id],
              )
            ).rows
          : [],
      }
    }
    case 'share': {
      const b = await read(c, a, id.parse(d.id), undefined, 'manage')
      const { login, shared, copy, edit } = z
        .object({
          login: z.string().max(100),
          shared: z.boolean(),
          copy: z.boolean(),
          edit: z.boolean(),
        })
        .parse(d)
      const who = login
        ? (
            await c.query(
              "SELECT id FROM accounts JOIN memberships ON account=id WHERE login=$1 AND role='Teacher' AND site=1 AND status='active'",
              [login],
            )
          ).rows[0]?.id
        : null
      check(!login || who, 'Преподаватель не найден')
      await c.query('UPDATE bank_items SET audience=$2,shared=$3,can_copy=$4,can_edit=$5 WHERE id=$1', [
        b.id,
        who,
        shared,
        copy,
        edit,
      ])
      return { ok: true }
    }
    case 'copy': {
      const b = await read(c, a, id.parse(d.id), undefined, 'copy'),
        load = id.parse(d.load)
      if (b.kind === 'work' && b.author !== a.id) {
        const w = work.parse(b.data),
          copied = new Map<string, number>()
        for (const ref of w.variants.flat()) {
          const key = ref.id + ':' + ref.rev
          if (!copied.has(key)) {
            check(copied.size < 100, 'Можно скопировать до 100 вопросов')
            const q = (
              await c.query('SELECT data FROM bank_versions WHERE item=$1 AND rev=$2', [ref.id, ref.rev])
            ).rows[0].data
            const result = await save(c, a, {
              load,
              state: 'ready',
              kind: 'question',
              data: { ...q, lesson: undefined },
            })
            copied.set(key, result.id)
          }
          ref.id = copied.get(key)!
          ref.rev = 1
        }
        b.data = w
      }
      return save(c, a, {
        kind: b.kind,
        load,
        state: 'draft',
        data: { ...b.data, title: ('Копия · ' + b.title).slice(0, 240), lesson: undefined },
      })
    }
    case 'bulk':
    case 'undo': {
      const ids =
        d.op === 'undo'
          ? (
              await c.query(
                'SELECT id,rev FROM bank_items WHERE batch=$1 AND author=$2 ORDER BY id FOR UPDATE',
                [z.uuid().parse(d.batch), a.id],
              )
            ).rows
          : z
              .array(z.object({ id, rev: id }))
              .min(1)
              .max(100)
              .parse(d.items)
      check(ids.length, 'Нет партии')
      for (const r of ids) {
        const b = await read(c, a, r.id, undefined, 'manage')
        check(
          r.rev === b.rev && (d.op !== 'undo' || b.rev === 1),
          'Записи изменились. Операция отменена',
        )
        const status = d.op === 'undo' ? 'trash' : state.parse(d.state)
        if (status === 'trash' || status === 'archive') {
          await c.query(
            'UPDATE bank_items SET state=$2,updated=now(),rev=rev+1,shared=false,audience=null WHERE id=$1',
            [b.id, status],
          )
          await c.query(
            'INSERT INTO bank_versions(item,rev,editor,load,state,data) VALUES($1,$2,$3,$4,$5,$6)',
            [b.id, b.rev + 1, a.id, b.load, status, b.data],
          )
        } else
          await save(c, a, {
            ...b,
            state: status,
            load: d.load || b.load,
            data: { ...b.data, section: d.section || b.section },
          })
      }
      return { count: ids.length }
    }
    default:
      check(false, 'Неизвестная операция')
  }
}

async function preview(c: PoolClient, a: Actor, input: unknown) {
  const d = z
    .object({
      id,
      rev: id.optional(),
      variant: id.max(20).default(1),
      view: z.enum(['student', 'key', 'sheet', 'criteria']).default('student'),
      phone: z.string().optional(),
    })
    .parse(input)
  const b = await read(c, a, d.id, d.rev)
  const w = b.kind === 'work' ? work.parse(b.data) : null
  const refs = w
    ? w.variants[d.variant - 1]
    : [{ id: b.id, rev: b.rev, points: b.data.points, section: '', seed: undefined }]
  check(refs, 'Вариант не найден')
  const rows = []
  let size = 0
  for (const ref of refs) {
    const raw = (
      await c.query('SELECT data FROM bank_versions WHERE item=$1 AND rev=$2', [ref.id, ref.rev])
    ).rows[0].data
    size += Buffer.byteLength(JSON.stringify(raw))
    check(size <= 24000000, 'Для печати уменьшите объём изображений')
    const q = permute(question.parse(raw), ref.seed)
    rows.push({
      ...learner(q),
      points: ref.points,
      section: ref.section,
      key:
        d.view === 'key'
          ? { answers: q.answers, tests: q.program?.tests, box: q.box, explanation: q.explanation }
          : undefined,
      criteria: d.view === 'criteria' ? q.criteria : undefined,
    })
  }
  const meta = (
    await c.query(
      'SELECT s.name, r.grade||r.letter AS label FROM teaching t JOIN school_classes r ON r.id=t.room JOIN subjects s ON s.id=t.subject WHERE t.id=$1',
      [b.load],
    )
  ).rows[0]
  return ejs.renderFile('themes/assessment/preview.ejs', {
    d,
    rows,
    meta,
    modes,
    title: w?.title || 'Предпросмотр вопроса',
    instruction: w?.instruction,
    minutes: w?.minutes,
    formula: (text: string) =>
      katex.renderToString(text, {
        output: 'mathml',
        trust: false,
        maxExpand: 150,
        maxSize: 10,
        throwOnError: false,
      }),
  })
}
export function assessment(app: FastifyInstance, { db, config }: Services) {
  const prefix = '/cabinet/bank'
  delivery(app, db, config.storage)
  app.get(prefix, async (req, res) => {
    teacher(req.actor!)
    return res
      .type('text/html')
      .send(await ejs.renderFile('themes/assessment/bank.ejs', { csrf: req.pageCsrf }))
  })
  for (const file of ['bank.js', 'program.js', 'preview.js', 'bank.css'])
    app.get(prefix + '/' + file, async (_, res) =>
      res
        .type(file.endsWith('css') ? 'text/css' : 'text/javascript')
        .send(await readFile('themes/assessment/' + file)),
    )
  app.post(prefix, { bodyLimit: 11500000 }, async (req) =>
    transaction(db, async (c) => {
      const a = await actor(c, req.sessionDigest!, true)
      requireAccess(a)
      return action(c, a, req.body)
    }),
  )
  app.post(prefix + '/export', { bodyLimit: 2000000 }, async (req, res) => {
    teacher(req.actor!)
    const { format, file } = await transaction(db, (c) => exportItems(c, req.actor!, req.body))
    return res
      .header('Content-Disposition', 'attachment; filename="bank.' + format + '"')
      .type('application/octet-stream')
      .send(file)
  })
  app.post(prefix + '/samples', { bodyLimit: 1000000 }, async (req, res) => {
    teacher(req.actor!)
    const rows = z
      .array(z.tuple([z.string(), z.string(), z.string(), z.string()]))
      .max(200)
      .parse(req.body)
    return res
      .header('Content-Disposition', 'attachment; filename="tests.csv"')
      .type('text/csv')
      .send(csv([['Ввод', 'Вывод', 'Вид', 'Вес'], ...rows]))
  })
  for (const type of ['preview', 'pdf'])
    app.get(
      prefix + '/' + type,
      { config: { rateLimit: { max: 40, timeWindow: 60000 } } },
      async (req, res) => {
        const html = await transaction(db, (c) => preview(c, req.actor!, req.query))
        if (type === 'pdf')
          return res
            .type('application/pdf')
            .header('Content-Disposition', 'attachment; filename="assessment.pdf"')
            .send(await renderPDF(html))
        return res.type('text/html').send(html)
      },
    )
}

import { service, exportRows } from './results.ts'
import { expire } from './delivery.ts'
import { sheet } from '../education/files.ts'
function delivery(app: FastifyInstance, db: Services['db'], storage: string) {
  const path = '/cabinet/tests'
  app.get(path, async (req, res) =>
    res
      .type('text/html')
      .send(await ejs.renderFile('themes/assessment/tests.ejs', { csrf: req.pageCsrf })),
  )
  for (const file of ['tests.js', 'tests.css'])
    app.get(path + '/' + file, async (_, res) =>
      res
        .type(file.endsWith('css') ? 'text/css' : 'text/javascript')
        .send(await readFile('themes/assessment/' + file)),
    )
  app.post(path, { bodyLimit: 3000000 }, async (req, res) => {
    const data = await transaction(db, async (c) => {
      const a = await actor(c, req.sessionDigest!, true)
      requireAccess(a)
      return service(c, a, req.body, storage)
    })
    if ('content' in data && Buffer.isBuffer(data.content))
      return res
        .header('Content-Disposition', 'attachment; filename="answer.' + data.format + '"')
        .type('application/octet-stream')
        .send(data.content)
    return data
  })
  app.post(path + '/export', async (req, res) => {
    const { matrix, format } = await transaction(db, async (c) => {
      const a = await actor(c, req.sessionDigest!, true)
      requireAccess(a)
      return exportRows(c, a, req.body)
    })
    const file =
      format === 'csv'
        ? Buffer.from(csv(matrix))
        : format === 'xlsx'
          ? await sheet(matrix, 'Результаты')
          : format === 'json'
            ? Buffer.from(JSON.stringify(matrix))
            : await renderPDF(
                ejs.render(
                  '<!doctype html><meta charset="utf-8"><style>@page{size:A4 landscape}table{border-collapse:collapse;width:100%;table-layout:fixed;font:9pt sans-serif}td{border:1px solid;padding:4px;overflow-wrap:anywhere}</style><table><%for(const r of matrix){%><tr><%for(const v of r){%><td><%=v%></td><%}%></tr><%}%></table>',
                  { matrix },
                ),
              )
    return res
      .header('Content-Disposition', 'attachment; filename="results.' + format + '"')
      .type('application/octet-stream')
      .send(file)
  })
  let busy = false
  const timer = setInterval(async () => {
    if (busy) return
    busy = true
    try {
      while ((await transaction(db, expire)) === 25) {}
    } catch {
      app.log.warn('Не удалось проверить сроки контрольных')
    } finally {
      busy = false
    }
  }, 3000)
  timer.unref()
  app.addHook('onClose', async () => {
    clearInterval(timer)
  })
}
