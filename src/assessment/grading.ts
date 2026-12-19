import { check, type Question } from './model.ts'

export function compareOutput(actual: string, expected: string, method: 'tokens' | 'exact') {
  const normal = (s: string) =>
    method === 'tokens' ? s.trim().replace(/\s+/gu, ' ') : s.replace(/\r\n?/g, '\n')
  return normal(actual) === normal(expected)
}
export function weighted(q: Question, passed: boolean[]) {
  const p = q.program
  check(p?.approved && passed.length === p.tests.length, 'Проверьте число проверок')
  let max = 0,
    score = 0
  p.tests.forEach((t, i) => {
    max += t.weight
    if (passed[i]) score += t.weight
  })
  check(max > 0, 'Нужны оцениваемые тесты')
  return p.partial ? Math.round(((q.points * score) / max) * 100) / 100 : score === max ? q.points : 0
}
export type Answer = string[] | { x: number; y: number }
export function evaluate(q: Question, answer: Answer): number | null {
  const m = q.mode
  if (['manual', 'essay', 'file', 'programming'].includes(m)) return null
  if (!Array.isArray(answer)) {
    check(m === 'area' && q.box, 'Ожидалась область')
    const [x, y, a, b] = q.box
    return answer.x >= x && answer.x <= a && answer.y >= y && answer.y <= b ? q.points : 0
  }
  const norm = (s: string) => {
    let v = s.normalize('NFC')
    if (!q.flags.includes('case')) v = v.toLowerCase()
    if (q.flags.includes('spaces')) v = v.replace(/\s/gu, '')
    if (q.flags.includes('punctuation')) v = v.replace(/\p{P}/gu, '')
    return v
  }
  if (m === 'number' || m === 'range') {
    const n = Number(answer[0]?.replace(',', '.')),
      target = Number(q.answers[0].replace(',', '.'))
    return answer.length === 1 &&
      /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(answer[0].trim()) &&
      Number.isFinite(n) &&
      Math.abs(n - target) <=
        (m === 'range' ? q.tolerance + Number.EPSILON * Math.max(1, Math.abs(n), Math.abs(target)) : 0)
      ? q.points
      : 0
  }
  if (['short', 'trace', 'media'].includes(m))
    return answer.length === 1 && q.answers.some((s) => norm(s) === norm(answer[0])) ? q.points : 0
  if (answer.length > q.answers.length) return 0
  if (
    m === 'multiple' &&
    (new Set(answer).size !== answer.length || answer.some((s) => !q.answers.includes(s)))
  )
    return 0
  const hits =
    m === 'multiple' ? answer.length : answer.filter((s, i) => norm(s) === norm(q.answers[i])).length
  return hits === q.answers.length
    ? q.points
    : q.flags.includes('partial')
      ? Math.round(((q.points * hits) / q.answers.length) * 100) / 100
      : 0
}

export type Entry = { value: Answer; language?: string; flag?: boolean }
export type Mark = {
  points: number | null
  skipped: boolean
  comment?: string
  note?: string
  reviewed?: boolean
  rubric?: number[]
}
export const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
export function validateEntry(q: Question, e: Entry) {
  const v = e.value,
    m = q.mode
  if (!Array.isArray(v)) {
    check(
      m === 'area' && [v.x, v.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1),
      'Проверьте координаты',
    )
    return
  }
  if (!v.length) return
  check(
    v.every((s) => !s.includes('\0')),
    'Недопустимый символ',
  )
  const many = ['order', 'match', 'groups', 'table', 'parts', 'gaps'].includes(m)
  check(
    m !== 'area' && v.length <= (many ? q.answers.length : m === 'multiple' ? q.options.length : 1),
    'Лишние значения',
  )
  if (['single', 'multiple', 'picture', 'select', 'order'].includes(m)) {
    const items = v.filter(Boolean)
    check(
      new Set(items).size === items.length &&
        items.every((s) => /^[1-9]\d*$/.test(s) && Number(s) <= q.options.length),
      'Неверный номер',
    )
  }
  if (m === 'boolean') check(['Верно', 'Неверно', ''].includes(v[0]), 'Неверный выбор')
  if (m === 'programming')
    check(
      q.program?.languages.some((l) => l.name === e.language),
      'Проверьте язык',
    )
}
export function assess(q: Question, e?: Entry, file = false): Mark {
  if (e) validateEntry(q, e)
  if (!e || (Array.isArray(e.value) && !e.value.some((s) => s.trim())))
    return { points: file ? null : 0, skipped: !file }
  return { points: evaluate(q, e.value), skipped: false }
}
