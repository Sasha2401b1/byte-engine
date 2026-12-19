import { buffer } from 'node:stream/consumers'
import { ZipFile } from 'yazl'
import { fromBufferPromise } from 'yauzl'
import { randomUUID } from 'node:crypto'
import { parse } from 'csv-parse/sync'
import { z } from 'zod'
import type { PoolClient } from 'pg'
import { digest, type Actor } from '../auth/access.ts'
import { Problem } from '../core/config.ts'
import { readTables, sheet } from '../education/files.ts'
import { id, editable } from '../education/school.ts'
import { question, check, validate, type Question } from './model.ts'
import { images, fingerprint, save, read } from './store.ts'
import { work } from './builder.ts'
const headers = ['Вопрос', 'Тип', 'Варианты', 'Ответы', 'Баллы', 'Уровень', 'Темы', 'Карточка JSON']
export function csv(rows: string[][]) {
  return (
    '\ufeff' +
    rows
      .map((row) =>
        row
          .map((v) => '"' + (/^[\s]*[=+@'-]/.test(v) ? "'" : '') + v.replaceAll('"', '""') + '"')
          .join(';'),
      )
      .join('\r\n')
  )
}
export function table(text: string, sep: string): string[][] {
  try {
    const rows: string[][] = parse(text, {
      delimiter: sep,
      bom: true,
      max_record_size: 64000,
      skip_empty_lines: true,
      to: 502,
    })
    check(rows.length <= 501, 'Лимит 500 строк')
    return rows.map((r) => r.map((s) => s.replace(/^'(?=\s*[=+@'-])/, '')))
  } catch {
    throw new Problem(400, 'Проверьте разделители, размер и число столбцов')
  }
}
export async function pack(value: unknown) {
  const data = Buffer.from(JSON.stringify(value))
  check(data.length <= 8000000, 'Уменьшите пакет до 8 МБ')
  const zip = new ZipFile(),
    out = buffer(zip.outputStream)
  zip.addBuffer(data, 'bank.json')
  zip.end()
  return out
}
export async function encode(items: Question[], format: string) {
  const obj = { schema: 'byte.questions/1', items }
  if (format === 'zip') return pack(obj)
  if (format === 'json') return Buffer.from(JSON.stringify(obj, null, 2))
  const matrix = [
    headers,
    ...items.map((q) => [
      q.title,
      q.mode,
      q.options.join('|'),
      q.answers.join('|'),
      String(q.points),
      String(q.level),
      q.topics.join('|'),
      JSON.stringify(q),
    ]),
  ]
  check(
    matrix.every((row) =>
      row.every((v) => v.length < 3900 && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v)),
    ) && Buffer.byteLength(JSON.stringify(matrix)) < 1500000,
    'Для больших карточек и изображений используйте ZIP',
  )
  return format === 'xlsx' ? sheet(matrix, 'Вопросы') : Buffer.from(csv(matrix))
}
export async function exportItems(c: PoolClient, a: Actor, input: unknown) {
  const { ids, format } = z
    .object({ ids: z.array(id).max(100), format: z.enum(['zip', 'csv', 'xlsx', 'json']) })
    .parse(input)
  const items: Question[] = []
  let size = 0
  for (const key of ids) {
    const r = await read(c, a, key, undefined, 'copy')
    if (r.kind === 'work') {
      check(ids.length === 1 && format === 'zip', 'Для работы выберите один ZIP')
      const w = work.parse(r.data),
        refs = new Map(w.variants.flat().map((x) => [x.id + ':' + x.rev, x]))
      const questions = []
      for (const ref of refs.values()) {
        const data = (
          await c.query('SELECT data FROM bank_versions WHERE item=$1 AND rev=$2', [ref.id, ref.rev])
        ).rows[0].data
        size += Buffer.byteLength(JSON.stringify(data))
        check(size < 8000000, 'Работа больше 8 МБ')
        questions.push({ id: ref.id, rev: ref.rev, data })
      }
      return { format, file: await pack({ schema: 'byte.work/1', work: w, questions }) }
    }
    size += Buffer.byteLength(JSON.stringify(r.data))
    check(size < 8000000, 'Уменьшите выборку')
    items.push(r.data)
  }
  if (!ids.length)
    items.push(
      question.parse({
        title: 'Чему равно 2 + 3?',
        mode: 'single',
        level: 1,
        points: 1,
        options: ['4', '5'],
        answers: ['2'],
      }),
    )
  return { format, file: await encode(items, format) }
}
export async function decode(input: Buffer, ext: string, map: number[]) {
  if (ext === 'zip') {
    const zip = await fromBufferPromise(input, { strictFileNames: true })
    try {
      check(zip.entryCount === 1, 'Ожидается один bank.json')
      for await (const entry of zip.eachEntry()) {
        check(
          entry.fileName === 'bank.json' && !entry.isEncrypted() && entry.uncompressedSize <= 8000000,
          'Недопустимый ZIP',
        )
        input = await buffer(await zip.openReadStreamPromise(entry))
      }
    } finally {
      zip.close()
    }
  }
  const text = () => new TextDecoder('utf-8', { fatal: true }).decode(input)
  if (ext === 'zip' || ext === 'json') {
    const obj = z
      .strictObject({
        schema: z.literal('byte.questions/1'),
        items: z.array(z.unknown()).min(1).max(500),
      })
      .parse(JSON.parse(text()))
    return { columns: [], rows: obj.items }
  }
  const tables =
    ext === 'csv'
      ? [table(text(), text().split('\n')[0].includes(';') ? ';' : ',')]
      : await readTables(input, ext)
  check(tables.length === 1 && tables[0].length <= 501, 'Нужна одна таблица до 500 вопросов')
  const [columns, ...data] = tables[0]
  check(columns && data.length, 'Нет данных')
  const rows = data.map((r) => {
    const [title, mode, options, answers, points, level, topics, json] = headers.map(
      (_, i) => r[map[i] ?? i] || '',
    )
    const split = (s: string) => (s ? s.split('|') : [])
    if (json) {
      try {
        const q = JSON.parse(json)
        if (
          [
            q.title,
            q.mode,
            q.options.join('|'),
            q.answers.join('|'),
            String(q.points),
            String(q.level),
            q.topics.join('|'),
          ].some((x, i) => x !== [title, mode, options, answers, points, level, topics][i])
        )
          return null
        return q
      } catch {
        return null
      }
    }
    return {
      title,
      mode,
      options: split(options),
      answers: split(answers),
      points: Number(points),
      level: Number(level),
      topics: split(topics),
    }
  })
  return { columns, rows }
}
export async function transfer(c: PoolClient, a: Actor, input: unknown) {
  const d = z
    .object({
      load: id,
      file: z.string().max(11000000),
      format: z.enum(['zip', 'json', 'csv', 'xlsx', 'docx']),
      map: z.array(z.int().min(-1).max(63)).max(8).default([]),
      confirm: z.string().optional(),
    })
    .parse(input)
  const l = await editable(c, a, d.load)
  await c.query('SELECT pg_advisory_xact_lock(607,$1)', [a.id])
  let parsed
  try {
    parsed = await decode(Buffer.from(d.file, 'base64'), d.format, d.map)
  } catch (e) {
    if (e instanceof Problem) throw e
    throw new Problem(400, 'Ошибка формата или версии пакета')
  }
  const disabled = (await c.query('SELECT tool FROM bank_tools WHERE NOT enabled')).rows.map(
    (r) => r.tool,
  )
  const seen = new Set<string>(),
    valid: Question[] = [],
    errors: string[] = []
  const existing = new Set(
    (
      await c.query(
        "SELECT fingerprint FROM bank_items WHERE author=$1 AND subject=$2 AND kind='question' AND state<>'trash' AND fingerprint=ANY($3)",
        [
          a.id,
          l.subject,
          parsed.rows
            .map((r) => question.safeParse(r))
            .filter((r) => r.success)
            .map((r) => fingerprint(r.data!)),
        ],
      )
    ).rows.map((r) => r.fingerprint),
  )
  for (const [i, row] of parsed.rows.entries()) {
    try {
      const q = question.parse(row)
      validate(q, true, disabled)
      await images(q)
      if (q.lesson)
        check(
          l.lessons.some((x: { number: number }) => x.number === q.lesson),
          'Нет урока КТП',
        )
      const key = fingerprint(q)
      check(!seen.has(key) && !existing.has(key), 'Повтор вопроса')
      seen.add(key)
      valid.push(q)
    } catch (e) {
      errors.push(
        'Строка ' +
          (i + (parsed.columns.length ? 2 : 1)) +
          ' · ' +
          (e instanceof Problem ? e.message : 'Тип, версия, баллы или данные неверны'),
      )
    }
  }
  const hash = digest(JSON.stringify([a.id, d.load, valid]))
  if (!d.confirm) return { columns: parsed.columns, errors, hash, titles: valid.map((q) => q.title) }
  check(d.confirm === hash && !errors.length, 'Данные изменились. Повторите проверку')
  const batch = randomUUID()
  for (const data of valid)
    await save(c, a, { load: d.load, kind: 'question', data, state: 'ready' }, batch)
  return { batch }
}
