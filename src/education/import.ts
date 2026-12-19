import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { PoolClient } from 'pg'
import type { Actor } from '../auth/access.ts'
import { Problem } from '../core/config.ts'
import { id, editable, one } from './school.ts'
import { plan, checkRevision, version, lesson, type Lesson } from './plans.ts'

const fields = [
  'number',
  'section',
  'title',
  'hours',
  'date',
  'actual',
  'homework',
  'type',
  'note',
] as const
const mapping = z.partialRecord(z.enum(fields), z.number().int().min(0).max(63))
const input = z.object({
  targets: z
    .array(
      z.object({
        load: id,
        rev: z.number().int().nonnegative(),
        columns: mapping,
        replace: z.array(id).max(500).default([]),
      }),
    )
    .min(1)
    .max(16),
  table: z
    .array(z.array(z.string().max(4000)).max(64))
    .min(1)
    .max(1000),
  start: id.max(1000),
  confirm: z.boolean(),
  epoch1904: z.boolean().default(false),
})
function date(s: string, epoch1904: boolean) {
  if (/^\d{5}$/.test(s))
    return new Date((Number(s) - (epoch1904 ? 24107 : 25569)) * 86400000).toISOString().slice(0, 10)
  return s.replace(
    /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/,
    (_, d, m, y) => y + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0'),
  )
}
export async function importPlan(c: PoolClient, a: Actor, body: unknown) {
  const { targets, table, start, confirm, epoch1904 } = input.parse(body)
  const results = []
  const captions = {
    number: 'Номер',
    title: 'Тема',
    hours: 'Часы',
    section: 'Раздел',
    date: 'План',
    actual: 'Факт',
    homework: 'Задание',
    type: 'Тип',
    note: 'Примечание',
  }
  const batch = randomUUID()
  let programme: number | undefined,
    scope = ''
  for (const target of targets.sort((a, b) => a.load - b.load)) {
    const l = await editable(c, a, target.load)
    checkRevision(l, target.rev)
    const key = [l.year, l.grade, l.subject, l.teacher].join(':')
    if (scope && scope !== key)
      throw new Problem(400, 'Выберите одну параллель, предмет и преподавателя')
    scope = key
    if (l.archived) throw new Problem(409, 'Восстановите план из архива')
    const rows: Lesson[] = []
    let section = ''
    for (let i = start - 1; i < table.length; i++) {
      const r = table[i]
      const get = (k: (typeof fields)[number]) => r[target.columns[k] ?? -1]?.trim() || ''
      const number = get('number'),
        title = get('title')
      if (
        !r.some((s) => s.trim()) ||
        /^\s*(итого|всего)/i.test(r.join(' ')) ||
        (!/\d/.test(number) && /^(тема|содержание)/i.test(title))
      )
        continue
      if (new Set(r.filter(Boolean)).size === 1 && (!number || !/^\d/.test(number))) {
        section = r.find(Boolean)!
        continue
      }
      const range = /^(\d+)\s*[-–—]\s*(\d+)$/.exec(number)
      const count = range ? Number(range[2]) - Number(range[1]) + 1 : 1
      if (
        count < 1 ||
        count > 100 ||
        rows.length + count > 500 ||
        !Number.isInteger(Number(get('hours')) / count)
      )
        throw new Problem(
          400,
          'Строка ' + (i + 1) + ' · проверьте диапазон номеров и распределение часов',
        )
      const dates = (field: 'date' | 'actual') => {
        const values = get(field)
          .split(/[;,\n]/)
          .map((s) => date(s.trim(), epoch1904))
        if (values.length !== count && get(field))
          throw new Problem(
            400,
            'Строка ' + (i + 1) + ' · укажите даты каждого урока через точку с запятой',
          )
        return values
      }
      const planned = dates('date'),
        actual = dates('actual')
      for (let offset = 0; offset < count; offset++) {
        const parsed = lesson.safeParse({
          number: range ? Number(range[1]) + offset : number,
          title,
          hours: Number(get('hours')) / count,
          date: planned[offset],
          actual: actual[offset],
          homework: get('homework'),
          section: get('section') || section,
          note: get('note'),
          type: get('type'),
          fixed: !!planned[offset],
        })
        if (
          !parsed.success ||
          [parsed.data.date, parsed.data.actual].some((v) => v && (v < l.starts || v > l.ends))
        )
          throw new Problem(
            400,
            'Строка ' + (i + 1) + ' · проверьте номер, тему, часы и даты для ' + l.label,
          )
        rows.push(parsed.data)
      }
    }
    if (!rows.length || !plan.safeParse(rows).success)
      throw new Problem(400, 'Нужно от 1 до 500 уроков без повторяющихся номеров')
    const current = plan.parse(l.lessons)
    const changes: string[] = []
    const candidates: number[] = []
    let replaced = 0
    const additions: Lesson[] = []
    for (const row of rows) {
      const old = current.find((x) => x.number === row.number)
      if (!old) {
        additions.push(row)
        continue
      }
      const differences = fields
        .filter(
          (k) =>
            target.columns[k] !== undefined &&
            old[k] !== row[k] &&
            k !== 'actual' &&
            !(k === 'date' && (old.fixed || old.actual)),
        )
        .map((k) => captions[k] + ' · ' + String(old[k] || '—') + ' → ' + String(row[k] || '—'))
      if (differences.length) {
        changes.push('№' + row.number + ' · ' + differences.join(', '))
        candidates.push(row.number)
        if (target.replace.includes(row.number)) {
          for (const k of fields) {
            if (
              target.columns[k] === undefined ||
              k === 'actual' ||
              k === 'number' ||
              (k === 'date' && (old.fixed || old.actual))
            )
              continue
            if (k === 'date') old.fixed = !!row.date
            Object.assign(old, { [k]: row[k] })
          }
          replaced++
        }
      }
    }
    const merged = plan.parse([...current, ...additions].sort((a, b) => a.number - b.number))
    if (Buffer.byteLength(JSON.stringify(merged)) > 1500000)
      throw new Problem(413, 'Уменьшите объём плана')
    const hours = merged.reduce((n, r) => n + r.hours, 0)
    results.push({
      label: l.label,
      rows: additions,
      hours,
      expected: l.hours,
      changes,
      candidates,
      load: l.id,
    })
    if (confirm) {
      if (!current.length)
        programme ??= (
          await one(c, 'INSERT INTO programmes(content) VALUES($1) RETURNING id', [
            JSON.stringify(rows.map(({ date, actual, fixed, ...base }) => base)),
          ])
        ).id
      if (!additions.length && !replaced)
        throw new Problem(
          409,
          'В ' + l.label + ' нет изменений. Выберите замену либо уберите класс из партии',
        )
      await version(c, a, l, merged, 'Импорт', current.length ? l.programme : programme)
      await c.query('UPDATE plan_versions SET import_batch=$3 WHERE load=$1 AND revision=$2', [
        l.id,
        l.rev + 1,
        batch,
      ])
    }
  }
  return { results }
}
