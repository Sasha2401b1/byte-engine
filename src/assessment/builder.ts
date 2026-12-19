import { z } from 'zod'
import type { PoolClient } from 'pg'
import { id, editable } from '../education/school.ts'
import type { Actor } from '../auth/access.ts'
import { check, common, type Question, settings, type Sample } from './model.ts'

const score = z.number().min(0).max(100)
export const scale = z
  .array(z.strictObject({ from: score, grade: z.string().trim().min(1).max(40) }))
  .min(1)
  .max(30)
  .refine((rows) => rows.every((r, i) => (i === 0 ? r.from === 0 : r.from > rows[i - 1].from)))
const ref = z.strictObject({
  id,
  rev: id,
  title: z.string().max(240).optional(),
  section: z.string().max(150).default(''),
  points: z.number().positive().max(10000).multipleOf(0.01),
  seed: id.optional(),
})
export const work = z.strictObject({
  ...common,
  mode: z.string().min(1).max(80),
  description: z.string().max(4000).default(''),
  instruction: z.string().max(4000).default(''),
  minutes: id.max(1440),
  attempts: id.max(100),
  pass: score,
  scale,
  template: z.boolean().default(false),
  variants: z.array(z.array(ref).max(100)).min(1).max(20),
  seed: id.optional(),
})
export type Work = z.infer<typeof work>
export const total = (v: Work['variants'][number]) =>
  Math.round(v.reduce((s, r) => s + r.points, 0) * 100) / 100
export function grade(w: Work, n: number) {
  const max = total(w.variants[0])
  check(max > 0 && n >= 0 && n <= max, 'Баллы вне диапазона')
  const percent = (100 * n) / max
  return {
    percent,
    passed: percent >= w.pass,
    grade: w.scale.filter((t) => percent >= t.from).at(-1)!.grade,
  }
}
export function random(seed: number) {
  let state = seed >>> 0
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
}
function shuffle<T>(list: T[], rng: () => number) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list
}
export function permute(q: Question, seed?: number): Question {
  if (
    !seed ||
    !q.flags.includes('shuffle') ||
    !['multiple', 'single', 'picture', 'select'].includes(q.mode)
  )
    return q
  const order = shuffle(
    q.options.map((_, i) => i),
    random(seed),
  )
  return {
    ...q,
    options: order.map((i) => q.options[i]),
    answers: q.answers.map((a) => String(order.indexOf(Number(a) - 1) + 1)),
  }
}
const rule = z.object({
  load: id,
  count: id.max(20),
  quota: z.tuple([z.int().min(0).max(100), z.int().min(0).max(100), z.int().min(0).max(100)]),
  seed: id,
  repeat: z.boolean(),
  fixed: z.array(id).max(100).default([]),
  topic: z.string().max(240).default(''),
  section: z.string().max(150).default(''),
  mode: z.string().max(80).default(''),
  mix: z.boolean().default(true),
  answers: z.boolean().default(true),
})
export async function assemble(c: PoolClient, a: Actor, input: unknown) {
  const d = rule.parse(input),
    l = await editable(c, a, d.load),
    rng = random(d.seed)
  const size = d.quota.reduce((s, n) => s + n)
  check(size > 0 && size <= 100, 'Нужно от 1 до 100 вопросов')
  const variants: Work['variants'] = Array.from({ length: d.count }, () => [])
  let fixed = 0
  for (const [index, n] of d.quota.entries()) {
    const rows = (
      await c.query(
        `SELECT id,rev,title,section,id=ANY($6) pinned FROM bank_items WHERE author=$1 AND subject=$2 AND kind='question' AND state='ready' AND level=$3 AND (id=ANY($6) OR (($4='' OR $4=ANY(topics)) AND ($5='' OR mode=$5) AND ($7='' OR section=$7))) ORDER BY pinned DESC,md5(id::text||':'||$8) LIMIT 2100`,
        [a.id, l.subject, index + 1, d.topic, d.mode, d.fixed, d.section, String(d.seed)],
      )
    ).rows
    const pins = rows.filter((r) => r.pinned),
      pool = rows.filter((r) => !r.pinned),
      need = n - pins.length
    fixed += pins.length
    check(need >= 0, 'Закреплено больше вопросов, чем задано для уровня ' + (index + 1))
    const deficit = need * (d.repeat ? 1 : d.count) - pool.length
    check(deficit <= 0, 'Уровень ' + (index + 1) + ' · не хватает вопросов: ' + deficit)
    for (const v of variants) {
      const selected = [
        ...pins,
        ...(d.repeat ? shuffle(pool, rng).slice(0, need) : pool.splice(0, need)),
      ]
      for (const r of selected)
        v.push({
          id: r.id,
          title: r.title,
          rev: r.rev,
          points: 1,
          section: r.section,
          ...(d.answers ? { seed: 1 + Math.floor(rng() * 1e9) } : {}),
        })
    }
  }
  check(fixed === d.fixed.length, 'Закреплённый вопрос недоступен или повторяется')
  if (d.mix) variants.forEach((v) => shuffle(v, rng))
  return variants
}
export async function verifyWork(
  c: PoolClient,
  w: Work,
  author: number,
  subject: string,
  ready: boolean,
) {
  const refs = w.variants.flat()
  check(!ready || total(w.variants[0]) > 0, 'Добавьте вопросы')
  for (const v of w.variants) {
    check(new Set(v.map((r) => r.id)).size === v.length, 'Повтор вопроса внутри варианта')
    if (ready) check(total(v) === total(w.variants[0]), 'Итоги вариантов должны совпадать')
  }
  const result = await c.query(
    `SELECT count(*)::int n FROM unnest($1::int[],$2::int[]) r(id,rev) JOIN bank_versions v ON v.item=r.id AND v.rev=r.rev JOIN bank_items b ON b.id=v.item JOIN teaching t ON t.id=v.load WHERE b.author=$3 AND b.kind='question' AND t.subject=$4 AND v.state='ready'`,
    [refs.map((r) => r.id), refs.map((r) => r.rev), author, subject],
  )
  check(result.rows[0].n === refs.length, 'Выберите готовые вопросы автора по этому предмету')
}
export function generate(input: unknown) {
  const d = settings.parse(input),
    rng = random(d.seed),
    tests: Sample[] = [],
    seen = new Set<string>()
  check(
    d.min <= d.max && d.low <= d.length && (d.kind !== 'string' || d.alphabet.length),
    'Проверьте границы и алфавит',
  )
  const chars = Array.from(d.alphabet)
  for (let i = 0; i < 2000 && tests.length < d.count; i++) {
    const edge = d.edges && i < 6
    const len =
      d.kind === 'numbers'
        ? d.length
        : edge
          ? i % 2
            ? d.length
            : d.low
          : d.low + Math.floor(rng() * (1 + d.length - d.low))
    const values = Array.from({ length: len }, (_, j) => {
      if (d.kind === 'string') return chars[edge ? i % chars.length : Math.floor(rng() * chars.length)]
      return String(
        edge
          ? [d.min, d.max, 0, j % 2 ? d.min : d.max, j % 2 ? d.max : d.min, 1][i]
          : d.min + Math.floor(rng() * (1 + d.max - d.min)),
      )
    })
    if (
      (d.kind !== 'string' &&
        (values.some((v) => +v < d.min || +v > d.max) || (d.nonzero && values[1] === '0'))) ||
      (d.unique && new Set(values).size !== len)
    )
      continue
    if (d.ordered) values.sort(d.kind === 'string' ? undefined : (a, b) => +a - +b)
    if (d.nonzero && values[1] === '0') continue
    const data =
      (d.kind === 'sequence' ? len + (len ? '\n' : '') : '') +
      values.join(d.kind === 'string' ? '' : d.separator)
    if (seen.has(data)) continue
    seen.add(data)
    tests.push({
      input: data,
      output: null,
      weight: 1,
      open: false,
      pin: false,
      stale: false,
      source: 'generator',
      note: edge ? 'Граница / особый случай' : 'Случайный ввод',
    })
  }
  return { tests, generator: d, missing: d.count - tests.length }
}
