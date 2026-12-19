import type { PoolClient } from 'pg'
import { Problem } from '../core/config.ts'

export async function lockTimetable(c: PoolClient) {
  await c.query('SELECT pg_advisory_xact_lock(70501)')
}
export async function checkTimetable(c: PoolClient, load: number) {
  const conflict = await c.query(
    `SELECT FROM school_meetings a JOIN school_meetings b ON a.scheduled=b.scheduled
 AND (a.slot,a.original)<>(b.slot,b.original)
 AND (a.period=b.period OR (a.begins<b.finishes AND a.finishes>b.begins))
 JOIN school_years y ON y.id=b.year
 WHERE a.load=$1 AND y.state<>'archive' AND (a.teacher=b.teacher OR EXISTS(
 SELECT FROM teaching_team e WHERE (e.load=a.load AND e.teacher=b.teacher AND a.substitute IS NULL)
 OR (e.load=b.load AND e.teacher=a.teacher AND b.substitute IS NULL)
 OR (e.load=a.load AND a.substitute IS NULL AND b.substitute IS NULL AND EXISTS(SELECT FROM teaching_team f WHERE f.load=b.load AND f.teacher=e.teacher))) OR
 (a.room=b.room AND (a.subgroup='' OR b.subgroup='' OR a.subgroup=b.subgroup OR EXISTS(
 SELECT FROM group_members m JOIN group_members n USING(enrolment) JOIN enrolments e ON e.id=m.enrolment
 WHERE m.load=a.load AND n.load=b.load AND e.departed IS NULL)))) LIMIT 1`,
    [load],
  )
  if (conflict.rowCount) throw new Problem(409, 'Преподаватель, класс или группа уже заняты')
}
