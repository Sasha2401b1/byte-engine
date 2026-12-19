import { check, type Question } from './model.ts'

// Контракт для №9. Авторизация и очередь исполнения появятся вместе с попытками.
export type CodeRequest = { task: number; revision: number; language: string; source: string }
export type CodeState =
  { status: 'unavailable' | 'queued' | 'running' } | { status: 'done'; message: string }
export interface Executor {
  check(request: CodeRequest): Promise<CodeState>
  tryInput(request: CodeRequest, input: string): Promise<CodeState>
  submit(request: CodeRequest, attempt: number): Promise<CodeState>
  status(job: string): Promise<CodeState>
}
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
      answer[0].trim() &&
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
