import { reconcile } from './merge.ts'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { PoolClient } from 'pg'
import { checkTimetable, lockTimetable } from './calendar.ts'
import { owner, type Actor } from '../auth/access.ts'
import { Problem } from '../core/config.ts'
import { idSchema } from '../publishing/model.ts'
import { editable, id, one, requireAccess } from './school.ts'

const date = z.union([z.literal(''), z.iso.date()]).default('')
const text = z.string().trim().max(2000).default('')
export const lesson = z.object({
  number: id.max(9999),
  title: z.string().trim().min(1).max(500),
  hours: id.max(100),
  section: text,
  type: text,
  homework: text,
  note: text,
  date,
  actual: date,
  fixed: z.boolean().default(false),
  open: z.boolean().default(false),
  files: z.array(z.uuid()).max(20).default([]),
  materials: z.array(idSchema).max(30).default([]),
})
export type Lesson = z.infer<typeof lesson>
export const plan = z
  .array(lesson)
  .max(500)
  .refine((rows) => new Set(rows.map((r) => r.number)).size === rows.length)
const target = z.object({ load: id, rev: z.number().int().nonnegative() })
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
const command = z.discriminatedUnion('op', [
  target.extend({
    op: z.literal('sync'),
    rows: plan,
    seen: z.number().int().optional(),
    chosen: z.record(z.string().max(40), z.enum(['mine', 'latest'])).default({}),
  }),
  target.extend({ op: z.literal('save'), rows: plan }),
  target.extend({ op: z.literal('undoImport') }),
  target.extend({ op: z.literal('restore'), revision: id }),
  target.extend({ op: z.literal('archive'), archived: z.boolean() }),
  target.extend({ op: z.literal('copy'), source: id }),
  target.extend({ op: z.literal('calendar'), from: z.iso.date() }),
  target.extend({
    op: z.literal('slot'),
    weekday: id.max(6),
    period: id.max(20),
    begins: time,
    finishes: time,
    parity: z.coerce.number().int().min(0).max(2),
    location: text,
  }),
  target.extend({
    op: z.literal('exception'),
    slot: id,
    original: z.iso.date(),
    replacement: date,
    substitute: z.union([z.literal(''), id]).default(''),
    number: z.union([z.literal(''), id]).default(''),
  }),
  target.extend({ op: z.literal('unslot'), slot: id }),
])
export async function version(
  c: PoolClient,
  a: Actor,
  l: any,
  rows: Lesson[],
  operation: string,
  programme = l.programme,
  archived = l.archived,
) {
  if (rows.some((x) => [x.date, x.actual].some((d) => d && (d < l.starts || d > l.ends))))
    throw new Problem(400, 'Дата за пределами учебного года')
  // Снятая публикация не должна блокировать закрытие доступа к уроку.
  const existing = new Set<string>(l.lessons.flatMap((r: Lesson) => r.materials))
  const ids = [...new Set(rows.flatMap((r) => r.materials))].filter((id) => !existing.has(id))
  if (
    ids.length !==
    (
      await c.query(
        "SELECT FROM materials WHERE site_id=1 AND status='published' AND id=ANY($1) FOR SHARE",
        [ids],
      )
    ).rowCount
  )
    throw new Problem(409, 'Один из материалов снят с публикации. Снимите привязку')
  const previousFiles = new Set(l.lessons.flatMap((x: Lesson) => x.files ?? []))
  const files = [...new Set(rows.flatMap((r) => r.files ?? []))].filter((k) => !previousFiles.has(k))
  if (files.length) {
    const found = await c.query('SELECT FROM school_files WHERE load=$1 AND id=ANY($2) FOR SHARE', [
      l.id,
      files,
    ])
    if (found.rowCount !== files.length)
      throw new Problem(409, 'Закрытый файл удалён или принадлежит другому плану')
  }
  const data = JSON.stringify(rows)
  if (Buffer.byteLength(data) > 1500000) throw new Problem(413, 'Уменьшите объём плана')
  if (!programme)
    programme = (await one(c, 'INSERT INTO programmes(content) VALUES($1) RETURNING id', [data])).id
  await c.query(
    'INSERT INTO plan_versions(load,revision,programme,content,archived,operation,author) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [l.id, l.rev + 1, programme, data, archived, operation, a.id],
  )
}
export function checkRevision(l: any, rev: number) {
  if (l.rev !== rev)
    throw new Problem(409, 'Версия уже изменилась. Сохраните свои правки и обновите страницу')
}
async function schedule(c: PoolClient, l: any, d: Extract<z.infer<typeof command>, { op: 'slot' }>) {
  if (d.weekday > l.days || d.begins >= d.finishes)
    throw new Problem(400, 'Проверьте день недели и время')
  await lockTimetable(c)
  await c.query(
    'INSERT INTO school_slots(load,weekday,period,begins,finishes,parity,location) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [l.id, d.weekday, d.period, d.begins, d.finishes, d.parity, d.location],
  )
  await checkTimetable(c, l.id)
}

async function distribute(c: PoolClient, l: any, from: string) {
  const dates = (
    await c.query(
      `SELECT scheduled::text AS day FROM school_meetings WHERE load=$1 AND scheduled>=$2 ORDER BY scheduled,begins`,
      [l.id, from],
    )
  ).rows.map((r) => r.day as string)
  const rows = plan.parse(l.lessons)
  const protectedRow = (x: Lesson) => x.actual || x.fixed || (x.date && x.date < from)
  for (const x of rows.filter(protectedRow)) {
    const i = dates.indexOf(x.date || x.actual)
    if (i >= 0) dates.splice(i, x.hours)
  }
  let missing = 0
  for (const x of rows)
    if (!protectedRow(x)) {
      const block = dates.splice(0, x.hours)
      missing += x.hours - block.length
      x.date = block.length === x.hours ? block[0] : ''
    }
  return { rows, missing, extra: dates.length }
}
export async function change(c: PoolClient, a: Actor, input: unknown) {
  const d = command.parse(input)
  if (d.op === 'undoImport') {
    const batch = await one(
      c,
      'SELECT import_batch FROM plan_versions WHERE load=$1 AND revision=$2 AND import_batch IS NOT NULL',
      [d.load, d.rev],
    )
    const members = await c.query(
      'SELECT load,revision FROM plan_versions WHERE import_batch=$1 ORDER BY load',
      [batch.import_batch],
    )
    for (const member of members.rows) {
      const target = await editable(c, a, member.load)
      checkRevision(target, member.revision)
      const previous =
        member.revision > 1
          ? await one(c, 'SELECT * FROM plan_versions WHERE load=$1 AND revision=$2', [
              member.load,
              member.revision - 1,
            ])
          : null
      await version(
        c,
        a,
        target,
        previous?.content ?? [],
        'Отмена импорта',
        previous?.programme ?? target.programme,
      )
    }
    return { ok: true }
  }
  const l = await editable(c, a, d.load)
  if (d.op === 'sync') {
    if (l.archived || d.rev > l.rev) throw new Problem(409, 'План недоступен для синхронизации')
    const base = d.rev
      ? plan.parse(
          (
            await one(c, 'SELECT content FROM plan_versions WHERE load=$1 AND revision=$2', [
              d.load,
              d.rev,
            ])
          ).content,
        )
      : []
    const latest = plan.parse(l.lessons)
    const { rows, conflicts } = reconcile(base, d.rows, latest, d.seen === l.rev ? d.chosen : {})
    if (conflicts.length) return { conflicts, seen: l.rev }
    if (isDeepStrictEqual(rows, latest)) return { ok: true, rev: l.rev, rows: latest }
    await version(c, a, l, plan.parse(rows), d.rev === l.rev ? 'Правка' : 'Объединение правок')
    return { ok: true, rev: l.rev + 1, rows }
  }
  checkRevision(l, d.rev)
  if (l.archived && d.op !== 'archive') throw new Problem(409, 'Сначала восстановите план из архива')
  switch (d.op) {
    case 'exception': {
      await lockTimetable(c)
      await one(c, 'SELECT FROM school_meetings WHERE load=$1 AND slot=$2 AND original=$3', [
        l.id,
        d.slot,
        d.original,
      ])
      if (d.substitute) {
        requireAccess(owner(a) && d.replacement)
        await one(
          c,
          "SELECT FROM memberships m JOIN accounts a ON a.id=m.account WHERE m.site=1 AND m.role='Teacher' AND a.status='active' AND a.id=$1",
          [d.substitute],
        )
      }
      if (!owner(a))
        requireAccess(
          !(
            await c.query(
              'SELECT FROM school_changes WHERE slot=$1 AND original=$2 AND substitute IS NOT NULL',
              [d.slot, d.original],
            )
          ).rowCount,
        )
      if (
        d.replacement &&
        (d.replacement < l.starts ||
          d.replacement > l.ends ||
          !(
            await c.query(
              'SELECT WHERE extract(isodow FROM $1::date)<=$2 AND NOT EXISTS(SELECT FROM school_periods WHERE year=$3 AND closed AND $1::date BETWEEN starts AND ends)',
              [d.replacement, l.days, l.year],
            )
          ).rowCount)
      )
        throw new Problem(400, 'Выберите учебный день')
      await c.query(
        'INSERT INTO school_changes(slot,original,replacement,substitute) VALUES($1,$2,$3,$4) ON CONFLICT(slot,original) DO UPDATE SET replacement=excluded.replacement,substitute=excluded.substitute',
        [d.slot, d.original, d.replacement || null, d.substitute || null],
      )
      await checkTimetable(c, l.id)
      const rows = plan.parse(l.lessons)
      if (d.number) {
        const x = rows.find((x) => x.number === d.number)
        if (!x || x.actual || x.date !== d.original)
          throw new Problem(409, 'Нужен непроведённый урок с исходной датой')
        x.date = d.replacement
        x.fixed = !!d.replacement
      }
      await version(c, a, l, rows, d.replacement ? 'Изменение расписания' : 'Отмена занятия')
      break
    }
    case 'calendar':
      return distribute(c, l, d.from)
    case 'slot':
      await schedule(c, l, d)
      break
    case 'unslot':
      await lockTimetable(c)
      if (!owner(a))
        requireAccess(
          !(
            await c.query('SELECT FROM school_changes WHERE slot=$1 AND substitute IS NOT NULL', [
              d.slot,
            ])
          ).rowCount,
        )
      await one(c, 'DELETE FROM school_slots WHERE id=$1 AND load=$2 RETURNING id', [d.slot, l.id])
      break
    case 'save':
      await version(c, a, l, d.rows, 'Правка')
      break
    case 'archive':
      await version(c, a, l, l.lessons, d.archived ? 'В архив' : 'Из архива', l.programme, d.archived)
      break
    case 'restore': {
      const old = await one(c, 'SELECT * FROM plan_versions WHERE load=$1 AND revision=$2', [
        l.id,
        d.revision,
      ])
      await version(c, a, l, old.content, 'Возврат к №' + d.revision, old.programme)
      break
    }
    case 'copy': {
      const src = await editable(c, a, d.source, false)
      if (l.lessons.length || src.subject !== l.subject || !src.lessons.length)
        throw new Problem(409, 'Нужен пустой план и тот же предмет')
      await version(
        c,
        a,
        l,
        plan
          .parse(src.lessons)
          .map((x) => ({ ...x, files: [], open: false, date: '', actual: '', fixed: false })),
        'Копия',
        src.programme,
      )
    }
  }
  return { ok: true }
}
