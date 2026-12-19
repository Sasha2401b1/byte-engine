import { z } from 'zod'
import type { PoolClient } from 'pg'
import type { Actor } from '../auth/access.ts'
import { Problem } from '../core/config.ts'
import { idSchema } from '../publishing/model.ts'
import { editable, id, one } from './school.ts'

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
  target.extend({ op: z.literal('save'), rows: plan }),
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
  const ids = [...new Set(rows.flatMap((r) => r.materials))]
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
  const data = JSON.stringify(rows)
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
  await c.query('SELECT pg_advisory_xact_lock(70501)')
  const conflict = await c.query(
    `SELECT FROM school_slots s JOIN teaching t ON t.id=s.load
 JOIN school_classes r ON r.id=t.room JOIN school_years y ON y.id=r.year
 WHERE y.starts<=$1 AND y.ends>=$2 AND y.state<>'archive' AND s.weekday=$3 AND (s.parity=0 OR $4=0 OR s.parity=$4)
 AND (s.period=$5 OR (s.begins<$6 AND s.finishes>$7))
 AND (t.teacher=$8 OR (t.room=$9 AND (t.subgroup='' OR $10='' OR t.subgroup=$10 OR EXISTS(
 SELECT FROM group_members a JOIN group_members b USING(enrolment) JOIN enrolments e ON e.id=a.enrolment
 WHERE a.load=t.id AND b.load=$11 AND e.departed IS NULL))))`,
    [
      l.ends,
      l.starts,
      d.weekday,
      d.parity,
      d.period,
      d.finishes,
      d.begins,
      l.teacher,
      l.room,
      l.subgroup,
      l.id,
    ],
  )
  if (conflict.rowCount) throw new Problem(409, 'Преподаватель, класс или группа уже заняты')
  await c.query(
    'INSERT INTO school_slots(load,weekday,period,begins,finishes,parity,location) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [l.id, d.weekday, d.period, d.begins, d.finishes, d.parity, d.location],
  )
}

async function distribute(c: PoolClient, l: any, from: string) {
  const dates = (
    await c.query(
      `SELECT day::date::text AS day FROM generate_series(greatest($1::date,$2::date)::timestamp,$3::timestamp,'1 day') day
 JOIN school_slots s ON s.load=$4 AND extract(isodow FROM day)=s.weekday
 WHERE (s.parity=0 OR s.parity=1+((day::date-date_trunc('week',$2::date)::date)/7)%2)
 AND NOT EXISTS(SELECT FROM school_periods p WHERE p.year=$5 AND p.closed AND day::date BETWEEN p.starts AND p.ends)
 ORDER BY day,s.begins`,
      [from, l.starts, l.ends, l.id, l.year],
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
  const l = await editable(c, a, d.load)
  checkRevision(l, d.rev)
  if (l.archived && d.op !== 'archive') throw new Problem(409, 'Сначала восстановите план из архива')
  switch (d.op) {
    case 'calendar':
      return distribute(c, l, d.from)
    case 'slot':
      await schedule(c, l, d)
      break
    case 'unslot':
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
        plan.parse(src.lessons).map((x) => ({ ...x, open: false, date: '', actual: '', fixed: false })),
        'Копия',
        src.programme,
      )
    }
  }
  return { ok: true }
}
