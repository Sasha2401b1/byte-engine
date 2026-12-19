import type { Pool } from 'pg'
import { owner, type Actor } from '../auth/access.ts'
// Вызывать с атрибутами записи из БД, а не с полями формы.
export async function education(
  db: Pool,
  a: Actor,
  action: 'results' | 'materials' | 'journal' | 'plan' | 'assessment' | 'exchange',
  record: { site: number; group: string; subject: string; teacher: number; student?: number },
) {
  if (record.site !== 1 || !record.subject || !record.group) return false
  if (owner(a)) return true
  const teacher = a.roles.includes('Teacher') && a.id === record.teacher
  const student =
    a.roles.includes('Student') && a.id === record.student && ['results', 'materials'].includes(action)
  if (!teacher && !student) return false
  return !!(
    await db.query(
      'SELECT FROM classrooms WHERE account=$1 AND site=$2 AND class_name=$3 AND subject=$4',
      [a.id, record.site, record.group, teacher ? record.subject : ''],
    )
  ).rowCount
}
