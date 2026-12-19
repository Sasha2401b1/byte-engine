import { checkTimetable, lockTimetable } from './calendar.ts'
import { z } from 'zod'
import type { PoolClient } from 'pg'
import { owner, type Actor } from '../auth/access.ts'
import { Problem } from '../core/config.ts'

export const id = z.coerce.number().int().positive().max(2147483647)
const name = z.string().trim().min(1).max(100)
const range = { starts: z.iso.date(), ends: z.iso.date() }
const label = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^(?:[1-9]|1[01])(?:[ -]?[А-ЯЁ])?$/)
const action = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('year'),
    name,
    ...range,
    days: z.coerce.number().int().min(5).max(6),
    zone: name,
    source: z.union([z.literal(''), id]).default(''),
    promote: z.boolean().default(false),
  }),
  z.object({ op: z.literal('state'), year: id, state: z.enum(['active', 'archive']) }),
  z.object({
    op: z.literal('subject'),
    name,
    key: z
      .string()
      .regex(/^[a-z][a-z0-9_-]{0,39}$/)
      .refine((k) => !['comics', 'all', 'constructor'].includes(k)),
  }),
  z.object({ op: z.literal('period'), year: id, name, ...range, closed: z.boolean() }),
  z.object({
    op: z.literal('room'),
    year: id,
    label,
    mentor: z.union([z.literal(''), id]),
  }),
  z.object({
    op: z.literal('assign'),
    room: id,
    teacher: id,
    subject: name,
    weekly: id.max(60),
    hours: id.max(2000),
    subgroup: z.string().trim().max(60),
  }),
  z.object({
    op: z.literal('enrol'),
    room: id,
    students: z.array(id).min(1).max(500),
    remove: z.boolean(),
  }),
  z.object({
    op: z.literal('classEdit'),
    room: id,
    label,
    mentor: z.union([z.literal(''), id]),
    archived: z.boolean(),
  }),
  z.object({
    op: z.literal('workload'),
    load: id,
    teacher: id,
    editors: z.array(id).max(25),
    weekly: id.max(60),
    hours: id.max(2000),
    subgroup: z.string().trim().max(60),
    suspended: z.boolean(),
    ...range,
  }),
  z.object({ op: z.literal('graduate'), room: id }),
  z.object({
    op: z.literal('periodEdit'),
    year: id,
    period: id,
    name,
    ...range,
    closed: z.boolean(),
    remove: z.boolean(),
  }),
  z.object({
    op: z.literal('subjectEdit'),
    key: name,
    name,
    abbreviation: z.string().trim().max(40),
    description: z.string().trim().max(1000),
    first: id.max(11),
    last: id.max(11),
    active: z.boolean(),
  }),
  z.object({ op: z.literal('members'), load: id, students: z.array(id).max(500) }),
])
export function requireAccess(ok: unknown): asserts ok {
  if (!ok) throw new Problem(403, 'Нет доступа к этой учебной записи')
}
export async function one(c: PoolClient, sql: string, params: unknown[]) {
  const row = (await c.query(sql, params)).rows[0]
  requireAccess(row)
  return row
}
export async function structure(c: PoolClient, a: Actor, input: unknown) {
  requireAccess(owner(a))
  const d = action.parse(input)
  const role = async (account: number, r: string) =>
    one(
      c,
      "SELECT FROM memberships JOIN accounts ON id=account WHERE account=$1 AND role=$2 AND site=1 AND status='active' FOR SHARE",
      [account, r],
    )
  if (d.op === 'subjectEdit')
    return one(
      c,
      'UPDATE subjects SET name=$2,abbreviation=$3,description=$4,first_grade=$5,last_grade=$6,active=$7 WHERE id=$1 RETURNING id',
      [d.key, d.name, d.abbreviation, d.description, d.first, d.last, d.active],
    )
  if (d.op === 'subject') return c.query('INSERT INTO subjects(id,name) VALUES($1,$2)', [d.key, d.name])
  if (d.op === 'year') {
    await one(c, 'SELECT FROM pg_timezone_names WHERE name=$1', [d.zone])
    const year = await one(
      c,
      'INSERT INTO school_years(name,starts,ends,days,zone) VALUES($1,$2,$3,$4,$5) RETURNING id',
      [d.name, d.starts, d.ends, d.days, d.zone],
    )
    if (d.source) {
      await one(c, 'SELECT FROM school_years WHERE id=$1 AND ends<$2 FOR SHARE', [d.source, d.starts])
      await c.query(
        `INSERT INTO school_classes(year,grade,letter,mentor)
       SELECT $1,grade+$2,letter,mentor FROM school_classes WHERE year=$3 AND NOT archived AND grade+$2<=11`,
        [year.id, d.promote ? 1 : 0, d.source],
      )
      if (d.promote)
        await c.query(
          `INSERT INTO enrolments(year,room,student)
       SELECT n.year,n.id,e.student FROM school_classes r JOIN school_classes n ON n.year=$1 AND n.grade=r.grade+1 AND n.letter=r.letter
       JOIN enrolments e ON e.room=r.id AND e.departed IS NULL
       JOIN accounts a ON a.id=e.student AND a.status='active'
       JOIN memberships m ON m.account=a.id AND m.site=1 AND m.role='Student' WHERE r.year=$2`,
          [year.id, d.source],
        )
    }
    return
  }
  if (d.op === 'state') {
    await c.query('LOCK TABLE school_years IN SHARE ROW EXCLUSIVE MODE')
    if (d.state === 'active') await c.query("UPDATE school_years SET state='draft' WHERE state='active'")
    return one(c, 'UPDATE school_years SET state=$2 WHERE id=$1 RETURNING id', [d.year, d.state])
  }
  const room =
    'year' in d
      ? null
      : await one(c, 'SELECT * FROM school_classes WHERE id=$1 FOR UPDATE', [
          'room' in d ? d.room : (await one(c, 'SELECT room FROM teaching WHERE id=$1', [d.load])).room,
        ])
  const year = 'year' in d ? d.year : room!.year
  const y = await one(
    c,
    "SELECT starts::text,ends::text FROM school_years WHERE id=$1 AND state<>'archive' FOR SHARE",
    [year],
  )
  if (room?.archived && d.op !== 'classEdit') throw new Problem(409, 'Класс в архиве')
  async function checkYear() {
    const affected = await c.query(
      'SELECT t.id FROM teaching t JOIN school_classes r ON r.id=t.room WHERE r.year=$1',
      [year],
    )
    for (const l of affected.rows) await checkTimetable(c, l.id)
  }
  switch (d.op) {
    case 'graduate':
      if (room!.grade !== 11) throw new Problem(400, 'Выпуск доступен только в 11 классе')
      await c.query(
        'UPDATE enrolments SET departed=now(),graduated=true WHERE room=$1 AND departed IS NULL',
        [d.room],
      )
      return c.query('UPDATE school_classes SET archived=true WHERE id=$1', [d.room])
    case 'classEdit':
      await lockTimetable(c)
      if (d.mentor) await role(d.mentor, 'Teacher')
      await c.query('UPDATE school_classes SET grade=$2,letter=$3,mentor=$4,archived=$5 WHERE id=$1', [
        d.room,
        parseInt(d.label),
        d.label.replace(/[0-9 -]/g, ''),
        d.mentor || null,
        d.archived,
      ])
      if (!d.archived) await checkYear()
      return
    case 'workload': {
      const previous = await one(c, 'SELECT * FROM teaching WHERE id=$1 FOR UPDATE', [d.load])
      await lockTimetable(c)
      if (d.starts < y.starts || d.ends > y.ends || d.starts > d.ends)
        throw new Problem(400, 'Проверьте сроки назначения')
      if (Boolean(previous.subgroup) !== Boolean(d.subgroup))
        throw new Problem(
          409,
          'Для смены состава между группой и целым классом создайте новое назначение',
        )
      await role(d.teacher, 'Teacher')
      const outside = await c.query(
        `SELECT FROM (SELECT content FROM plan_versions WHERE load=$1 ORDER BY revision DESC LIMIT 1) v,
        jsonb_array_elements(v.content) x WHERE (x->>'date'<>'' AND (x->>'date')::date NOT BETWEEN $2 AND $3) OR
        (x->>'actual'<>'' AND (x->>'actual')::date NOT BETWEEN $2 AND $3)`,
        [d.load, d.starts, d.ends],
      )
      if (outside.rowCount && !d.suspended)
        throw new Problem(409, 'Вне срока назначения остались уроки. Сначала исправьте даты КТП')
      await c.query(
        'UPDATE teaching SET teacher=$2,weekly=$3,hours=$4,subgroup=$5,suspended=$6,starts_on=$7,ends_on=$8 WHERE id=$1',
        [d.load, d.teacher, d.weekly, d.hours, d.subgroup, d.suspended, d.starts, d.ends],
      )
      await c.query('DELETE FROM teaching_team WHERE load=$1', [d.load])
      for (const editor of new Set(d.editors)) {
        if (editor === d.teacher) continue
        await role(editor, 'Teacher')
        await c.query('INSERT INTO teaching_team VALUES($1,$2)', [d.load, editor])
      }
      await checkTimetable(c, d.load)
      return
    }
    case 'periodEdit':
      await lockTimetable(c)
      if (d.remove)
        await one(c, 'DELETE FROM school_periods WHERE id=$1 AND year=$2 RETURNING id', [d.period, year])
      else {
        if (d.starts < y.starts || d.ends > y.ends) throw new Problem(400, 'Период вне учебного года')
        await one(
          c,
          'UPDATE school_periods SET starts=$3,ends=$4,name=$5,closed=$6 WHERE id=$1 AND year=$2 RETURNING id',
          [d.period, year, d.starts, d.ends, d.name, d.closed],
        )
      }
      await checkYear()
      return
    case 'period':
      if (d.starts < y.starts || d.ends > y.ends) throw new Problem(400, 'Период вне учебного года')
      return c.query('INSERT INTO school_periods(year,name,starts,ends,closed) VALUES($1,$2,$3,$4,$5)', [
        year,
        d.name,
        d.starts,
        d.ends,
        d.closed,
      ])
    case 'room':
      if (d.mentor) await role(d.mentor, 'Teacher')
      return c.query('INSERT INTO school_classes(year,grade,letter,mentor) VALUES($1,$2,$3,$4)', [
        year,
        parseInt(d.label),
        d.label.replace(/[0-9 -]/g, ''),
        d.mentor || null,
      ])
    case 'assign':
      await one(
        c,
        'SELECT FROM subjects WHERE id=$1 AND active AND $2 BETWEEN first_grade AND last_grade',
        [d.subject, room!.grade],
      )
      await role(d.teacher, 'Teacher')
      return c.query(
        'INSERT INTO teaching(room,subject,teacher,weekly,hours,subgroup) VALUES($1,$2,$3,$4,$5,$6)',
        [d.room, d.subject, d.teacher, d.weekly, d.hours, d.subgroup],
      )
    case 'enrol':
      for (const student of [...new Set(d.students)].sort((a, b) => a - b)) {
        if (!d.remove) await role(student, 'Student')
        await c.query(
          'UPDATE enrolments SET departed=now() WHERE year=$1 AND student=$2 AND departed IS NULL AND (room=$3)=$4',
          [year, student, d.room, d.remove],
        )
        if (!d.remove)
          await c.query(
            'INSERT INTO enrolments(year,room,student) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [year, d.room, student],
          )
      }
      break
    case 'members':
      await lockTimetable(c)
      await one(c, "SELECT FROM teaching WHERE id=$1 AND subgroup<>''", [d.load])
      await c.query('DELETE FROM group_members WHERE load=$1', [d.load])
      const inserted = await c.query(
        'INSERT INTO group_members SELECT $1,id FROM enrolments WHERE room=$2 AND student=ANY($3) AND departed IS NULL',
        [d.load, room!.id, d.students],
      )
      if (inserted.rowCount !== d.students.length) throw new Problem(400, 'Проверьте состав класса')
      await checkTimetable(c, d.load)
  }
}

const permitted = `NOT r.archived AND NOT t.suspended AND (t.starts_on IS NULL OR (now() AT TIME ZONE y.zone)::date BETWEEN t.starts_on AND t.ends_on)`
export const loads = `SELECT t.*,(${permitted}) permitted,r.archived room_archived,ARRAY(SELECT teacher FROM teaching_team WHERE load=t.id) editors,r.year,r.grade,r.grade||CASE WHEN r.letter='' THEN '' ELSE '-'||r.letter END AS label,
 y.name AS school,CASE WHEN r.archived OR t.suspended THEN 'archive' ELSE y.state END state,y.days,coalesce(t.starts_on,y.starts)::text starts,coalesce(t.ends_on,y.ends)::text ends,y.starts::text year_start,y.ends::text year_end,(now() AT TIME ZONE y.zone)::date::text AS today,
 s.name,coalesce(v.revision,0) rev,coalesce(v.content,'[]') lessons,coalesce(v.archived,false) archived,v.programme
 FROM teaching t JOIN school_classes r ON r.id=t.room JOIN school_years y ON y.id=r.year
 JOIN subjects s ON s.id=t.subject
 LEFT JOIN LATERAL (SELECT * FROM plan_versions WHERE load=t.id ORDER BY revision DESC LIMIT 1) v ON true`
export async function editable(c: PoolClient, a: Actor, load: number, write = true) {
  await one(
    c,
    'SELECT FROM teaching t JOIN school_classes r ON r.id=t.room JOIN school_years y ON y.id=r.year WHERE t.id=$1 FOR UPDATE OF t FOR SHARE OF y,r',
    [load],
  )
  const row = await one(c, loads + ' WHERE t.id=$1', [load])
  requireAccess(
    owner(a) ||
      (a.roles.includes('Teacher') &&
        row.permitted &&
        (row.teacher === a.id || row.editors.includes(a.id))),
  )
  if (write && row.state === 'archive') throw new Problem(409, 'Учебный год в архиве')
  return row
}

export async function dashboard(c: PoolClient, a: Actor, selected?: number) {
  const admin = owner(a),
    teacher = admin || a.roles.includes('Teacher')
  requireAccess(teacher || a.roles.includes('Student'))
  const rows = async (sql: string, ...args: unknown[]) => (await c.query(sql, args)).rows
  const list = teacher
    ? await rows(
        loads +
          ` WHERE $1 OR (${permitted} AND (t.teacher=$2 OR EXISTS(SELECT FROM teaching_team WHERE load=t.id AND teacher=$2))) ORDER BY y.starts DESC,r.grade,r.letter,t.id`,
        admin,
        a.id,
      )
    : await rows(
        loads +
          ` WHERE y.state='active' AND ${permitted} AND EXISTS (SELECT FROM enrolments e WHERE e.student=$1 AND e.room=t.room AND departed IS NULL
 AND (t.subgroup='' OR EXISTS(SELECT FROM group_members g WHERE g.load=t.id AND g.enrolment=e.id)))`,
        a.id,
      )
  const current = list.find((l) => l.id === selected)
  if (selected) requireAccess(current)
  const slots = await rows(
    'SELECT s.*,s.begins::text,s.finishes::text FROM school_slots s WHERE load=ANY($1) ORDER BY s.weekday,s.begins',
    list.map((l) => l.id),
  )
  for (const l of list) {
    if (!teacher)
      l.lessons = l.archived
        ? []
        : l.lessons
            .filter((x: any) => x.open)
            .map(({ number, title, date, homework, materials, files, type }: any) => ({
              number,
              title,
              date,
              homework,
              materials,
              files: files ?? [],
              type,
            }))
    l.slots = slots.filter((s) => s.load === l.id)
  }
  const changes = await rows(
    `SELECT s.load,s.period,x.original::text,x.replacement::text,x.substitute IS NOT NULL AS replaced FROM school_changes x JOIN school_slots s ON s.id=x.slot WHERE s.load=ANY($1) ORDER BY x.original`,
    list.map((l) => l.id),
  )
  const substitutions = teacher
    ? await rows(
        `SELECT m.scheduled::text,m.period,m.location,r.grade,r.letter,s.name
 FROM school_meetings m JOIN school_classes r ON r.id=m.room JOIN teaching t ON t.id=m.load
 JOIN subjects s ON s.id=t.subject JOIN school_years y ON y.id=r.year WHERE y.state='active' AND m.substitute=$1 ORDER BY m.scheduled`,
        a.id,
      )
    : []
  const students =
    teacher && current
      ? await rows(
          `SELECT a.login FROM enrolments e JOIN accounts a ON a.id=e.student JOIN memberships m ON m.account=a.id AND m.site=1 AND m.role='Student'
  WHERE e.room=$1 AND e.departed IS NULL AND a.status='active' AND ($2='' OR EXISTS(SELECT FROM group_members g WHERE g.load=$3 AND g.enrolment=e.id)) ORDER BY a.login`,
          current.room,
          current.subgroup,
          current.id,
        )
      : []
  const ids = list.flatMap((l) => l.lessons.flatMap((x: any) => x.materials))
  const materials = await rows(
    `SELECT m.id,m.title,k.name kind FROM materials m JOIN material_types k ON k.id=m.kind WHERE m.status='published' AND m.site_id=1 AND m.id=ANY($1)`,
    ids,
  )
  const attachments = current
    ? await rows(
        'SELECT id,label FROM school_files WHERE load=$1 AND ($2 OR id=ANY($3)) ORDER BY stamp',
        current.id,
        teacher,
        current.lessons.flatMap((x: any) => x.files ?? []),
      )
    : []
  const favorites = await rows(
    "SELECT m.id,m.title FROM school_favorites f JOIN materials m ON m.id=f.material WHERE f.account=$1 AND m.status='published'",
    a.id,
  )
  const history =
    teacher && current
      ? await rows(
          'SELECT revision,operation,stamp,import_batch FROM plan_versions WHERE load=$1 ORDER BY revision DESC',
          selected,
        )
      : []
  const management = admin
    ? {
        years: await rows(
          'SELECT *,starts::text,ends::text FROM school_years ORDER BY school_years.starts DESC',
        ),
        periods: await rows(
          'SELECT *,starts::text,ends::text FROM school_periods ORDER BY school_periods.starts',
        ),
        rooms: await rows(
          'SELECT r.*,y.name FROM school_classes r JOIN school_years y ON y.id=r.year ORDER BY year,grade,letter',
        ),
        people: await rows(
          "SELECT id,login,role FROM accounts JOIN memberships ON account=id WHERE site=1 AND status='active' ORDER BY login",
        ),
        roster: await rows(
          'SELECT e.*,a.login,ARRAY(SELECT load FROM group_members WHERE enrolment=e.id) groups FROM enrolments e LEFT JOIN accounts a ON a.id=e.student ORDER BY joined DESC',
        ),
        subjects: await rows('SELECT * FROM subjects ORDER BY name'),
      }
    : null
  return {
    changes,
    substitutions,
    students,
    teacher,
    management,
    list,
    current,
    history,
    materials,
    favorites,
    attachments,
  }
}
