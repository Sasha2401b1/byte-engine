import { isDeepStrictEqual as equal } from 'node:util'
import type { Lesson } from './plans.ts'

type Resolution = Record<string, 'mine' | 'latest'>
export type Conflict = { key: string; number: number; field: string; mine: unknown; latest: unknown }

// Номер — ключ строки внутри нагрузки. Переименование номера считается удалением и добавлением.
export function reconcile(base: Lesson[], mine: Lesson[], latest: Lesson[], chosen: Resolution) {
  const indexed = (rows: Lesson[]) => new Map(rows.map((x) => [x.number, x]))
  const a = indexed(base),
    b = indexed(mine),
    c = indexed(latest)
  const conflicts: Conflict[] = [],
    rows: Lesson[] = []
  for (const number of new Set([...a.keys(), ...b.keys(), ...c.keys()])) {
    function select<T>(field: string, old: T, local: T, remote: T): T {
      if (equal(local, old) || equal(local, remote)) return remote
      if (equal(remote, old)) return local
      const key = number + '.' + field
      if (!chosen[key])
        conflicts.push({ key, number, field, mine: local ?? null, latest: remote ?? null })
      return chosen[key] === 'mine' ? local : remote
    }
    const old = a.get(number),
      local = b.get(number),
      remote = c.get(number)
    // Не публикуем автоматически чужую параллельную правку закрытого урока.
    if (!old || !local || !remote || local.open !== remote.open) {
      const result = select('row', old, local, remote)
      if (result) rows.push(result)
      continue
    }
    const merged = { ...remote }
    for (const k of Object.keys(old) as (keyof Lesson)[]) {
      if (k === 'fixed' || k === 'date') continue
      Object.assign(merged, { [k]: select(k, old[k], local[k], remote[k]) })
    }
    const timing = (x: Lesson) => ({ date: x.date, fixed: x.fixed })
    Object.assign(merged, select('date', timing(old), timing(local), timing(remote)))
    rows.push(merged)
  }
  return { rows: rows.sort((x, y) => x.number - y.number), conflicts }
}
