import sharp from 'sharp'
import { statfs, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { PoolClient } from 'pg'
import { randomInt, createHash } from 'node:crypto'
import { z } from 'zod'
import katex from 'katex'
import type { Actor } from '../auth/access.ts'
import { editable, id, loads, one, requireAccess } from '../education/school.ts'
import { Problem } from '../core/config.ts'
import { read, teacher } from './store.ts'
import { check, learner, type Question } from './model.ts'
import { grade, permute, total, work, type Work } from './builder.ts'
import { assess, round, validateEntry, type Entry, type Mark } from './grading.ts'

export const settings = z
  .object({
    title: z.string().trim().min(1).max(240),
    mode: z.enum([
      'Контрольная',
      'Проверочная',
      'Самостоятельная',
      'Домашняя',
      'Диагностическая',
      'Тренировочная',
      'Итоговая',
      'Практическая',
    ]),
    minutes: id.max(1440),
    attempts: id.max(100),
    distribution: z.enum(['even', 'random', 'manual']).default('even'),
    shuffle: z.boolean().default(false),
    skip: z.boolean().default(true),
    back: z.boolean().default(true),
    change: z.boolean().default(false),
    policy: z.enum(['best', 'last', 'average', 'teacher']).default('best'),
    publish: z.enum(['manual', 'auto', 'class', 'time']).default('manual'),
    at: z.iso.datetime().optional(),
    visible: z
      .array(
        z.enum(['grade', 'points', 'percent', 'errors', 'answers', 'keys', 'explanation', 'comment']),
      )
      .default(['grade', 'points', 'percent']),
    formats: z
      .array(z.enum(['png', 'jpeg', 'webp', 'txt', 'stl']))
      .max(5)
      .default(['png', 'jpeg', 'webp', 'txt', 'stl']),
  })
  .refine((s) => s.publish !== 'time' || s.at)
export const assignment = z.object({
  item: id,
  rev: id,
  settings,
  targets: z
    .array(
      z.object({
        load: id,
        lesson: id.optional(),
        students: z.array(id).max(500).optional(),
        variants: z.record(z.string(), id).default({}),
        opens: z.iso.datetime({ local: true }),
        closes: z.iso.datetime({ local: true }),
      }),
    )
    .min(1)
    .max(40),
})
export const roster = `SELECT e.student,a.login,t.id AS load FROM teaching t JOIN school_classes r ON r.id=t.room JOIN school_years y ON y.id=r.year
JOIN enrolments e ON e.room=t.room AND e.departed IS NULL JOIN accounts a ON a.id=e.student AND a.status='active'
JOIN memberships m ON m.account=a.id AND m.site=1 AND m.role='Student'
WHERE y.state='active' AND NOT r.archived AND NOT t.suspended AND (t.starts_on IS NULL OR (now() AT TIME ZONE y.zone)::date BETWEEN t.starts_on AND t.ends_on)
AND (t.subgroup='' OR EXISTS(SELECT FROM group_members g WHERE g.load=t.id AND g.enrolment=e.id))`
export const allowedLoads = `SELECT l.*,y.zone FROM (${loads}) l JOIN school_years y ON y.id=l.year WHERE l.state='active' AND l.permitted AND (l.teacher=$1 OR $1=ANY(l.editors))`
export async function history(
  c: PoolClient,
  delivery: number,
  actor: number | null,
  action: string,
  candidate: number | null = null,
  detail: object = {},
  batch?: string,
) {
  await c.query(
    'INSERT INTO delivery_history(delivery,actor,action,candidate,detail,batch) VALUES($1,$2,$3,$4,$5,$6)',
    [delivery, actor, action, candidate, detail, batch],
  )
}
async function copyMedia(c: PoolClient, path: string, storage?: string) {
  check(storage && /^\/(lessons|materials|comics)\/.+\.mp4$/.test(path), 'Нужен доступный локальный MP4')
  const { rows } = await c.query(
    'SELECT sha256,bytes FROM resources WHERE path=$1 AND owner_id IS NULL',
    [path.slice(1)],
  )
  const r = rows[0]
  check(
    r && /^[a-f0-9]{64}$/.test(r.sha256) && r.bytes > 0 && r.bytes <= 8388608,
    'Запись недоступна для фиксации или превышает 8 МиБ',
  )
  const file = join(storage, 'resources', r.sha256)
  const info = await stat(file).catch(() => null)
  check(info?.isFile() && info.size === r.bytes, 'Нет локального файла')
  const data = await readFile(file)
  check(
    createHash('sha256').update(data).digest('hex') === r.sha256 &&
      data.toString('ascii', 4, 8) === 'ftyp',
    'Запись повреждена',
  )
  return data
}
export async function assign(c: PoolClient, a: Actor, input: unknown, storage?: string) {
  const d = assignment.parse(input),
    b = await read(c, a, d.item, d.rev)
  requireAccess(b.author === a.id && b.kind === 'work' && b.state === 'ready')
  const w = work.parse(b.data),
    refs = w.variants.flat()
  const size = await one(
    c,
    `SELECT sum(octet_length(data::text)) bytes FROM unnest($1::int[],$2::int[]) r(i,v) JOIN bank_versions ON item=i AND rev=v`,
    [refs.map((r) => r.id), refs.map((r) => r.rev)],
  )
  check(Number(size.bytes) <= 24000000, 'Уменьшите изображения. Лимит редакций всех вариантов 24 МБ')
  const data = await c.query(
    `SELECT data FROM unnest($1::int[],$2::int[]) r(i,v) JOIN bank_versions ON item=i AND rev=v WHERE state='ready'`,
    [refs.map((r) => r.id), refs.map((r) => r.rev)],
  )
  check(data.rowCount === refs.length, 'Нет готовых редакций')
  const media = new Map<string, Buffer>()
  let bytes = 0
  for (const row of data.rows) {
    const q: Question = row.data
    for (const block of q.blocks)
      if (block.tool === 'media') {
        const data = media.get(block.value) ?? (await copyMedia(c, block.value, storage))
        bytes += data.length
        check(bytes <= 8388608, 'Общий объём медиа до 8 МиБ')
        media.set(block.value, data)
      }
    check(
      !q.blocks.some((b) => b.tool === 'link'),
      'Ссылочный материал нельзя зафиксировать. Вставьте изображение или текст в редакцию.',
    )
    check(
      !q.program || q.program.manual,
      'Автозапуск недоступен. Создайте редакцию для ручной проверки.',
    )
  }
  const seen = new Set<number>(),
    ids: number[] = []
  for (const t of d.targets.sort((l, r) => l.load - r.load)) {
    const l = await editable(c, a, t.load)
    requireAccess(
      l.subject === b.subject &&
        l.state === 'active' &&
        l.permitted &&
        (l.teacher === a.id || l.editors.includes(a.id)),
    )
    check(
      !t.lesson || l.lessons.some((x: { number: number }) => x.number === t.lesson),
      'Урок не найден',
    )
    const students = (
      await c.query(
        roster + ' AND t.id=$1 AND ($2::int[] IS NULL OR e.student=ANY($2)) ORDER BY a.login',
        [t.load, t.students],
      )
    ).rows
    requireAccess(!t.students || new Set(t.students).size === students.length)
    const unique = students.filter((s) => !seen.has(s.student))
    if (!unique.length) continue
    check(t.opens < t.closes, 'Проверьте сроки')
    const { id: key } = await one(
      c,
      `INSERT INTO deliveries(creator,load,item,rev,settings,opens,closes) SELECT $1,$2,$3,$4,$5,$6::timestamp AT TIME ZONE zone,$7::timestamp AT TIME ZONE zone FROM school_years WHERE id=$8 RETURNING id`,
      [a.id, t.load, d.item, d.rev, { ...d.settings, lesson: t.lesson }, t.opens, t.closes, l.year],
    )
    for (const [path, content] of media)
      await c.query('INSERT INTO delivery_media VALUES($1,$2,$3)', [key, path, content])
    ids.push(key)
    const n = w.variants.length
    const variants = unique.map(({ student }, i) => {
      seen.add(student)
      const v =
        d.settings.distribution === 'manual'
          ? t.variants[student]
          : d.settings.distribution === 'random'
            ? randomInt(n) + 1
            : (i % n) + 1
      check(v && v <= n, 'Выберите вариант каждому ученику')
      return v
    })
    await c.query(
      'INSERT INTO candidates(delivery,student,variant) SELECT $1,* FROM unnest($2::int[],$3::int[])',
      [key, unique.map((r) => r.student), variants],
    )
    await history(c, key, a.id, 'Назначение')
  }
  check(ids.length, 'Нет получателей')
  return ids
}
export type Attempt = {
  id: number
  candidate: number
  ordinal: number
  variant: number
  layout: { index: number; seed?: number }[]
  started: Date
  deadline: Date
  finished: Date | null
  version: number
  answers: Record<number, Entry>
  result: Result | null
  invalid: boolean
  paused_ms: string
  activity: Date
  furthest: number
}
export type Result = ReturnType<typeof summary>
export function summary(w: Work, marks: Mark[]) {
  const points = round(marks.reduce((n, m) => n + (m.points ?? 0), 0)),
    max = total(w.variants[0])
  return {
    ...grade(w, points),
    points,
    max,
    marks,
    pending: marks.filter((m) => m.points === null).length,
    skipped: marks.filter((m) => m.skipped).length,
  }
}
export async function questions(c: PoolClient, w: Work, t: Attempt) {
  const refs = t.layout.map((o) => w.variants[t.variant - 1][o.index])
  const { rows } = await c.query(
    'SELECT data FROM unnest($1::int[],$2::int[]) WITH ORDINALITY r(i,v,n) JOIN bank_versions ON item=i AND rev=v ORDER BY n',
    [refs.map((r) => r.id), refs.map((r) => r.rev)],
  )
  check(rows.length === refs.length, 'Редакция недоступна')
  return rows.map(({ data }, i) => ({
    ...permute(data, t.layout[i].seed ?? refs[i].seed),
    points: refs[i].points,
  }))
}
export async function withMedia(c: PoolClient, delivery: number, qs: Question[]) {
  const blocks = qs.flatMap((q) => q.blocks).filter((b) => b.tool === 'media')
  if (!blocks.length) return qs
  const paths = [...new Set(blocks.map((b) => b.value))]
  const { rows } = await c.query(
    'SELECT path,content FROM delivery_media WHERE delivery=$1 AND path=ANY($2)',
    [delivery, paths],
  )
  check(rows.length === paths.length, 'Запись недоступна')
  for (const b of blocks) b.value = rows.find((r) => r.path === b.value)!.content.toString('base64')
  return qs
}
export function publicQuestion(q: Question) {
  const view = learner(q)
  return {
    ...view,
    fields: ['order', 'table', 'match', 'groups', 'parts', 'gaps'].includes(q.mode)
      ? q.answers.length
      : 1,
    blocks: view.blocks.map((b) =>
      b.tool === 'formula'
        ? {
            ...b,
            math: katex.renderToString(b.value, {
              output: 'mathml',
              trust: false,
              maxExpand: 150,
              maxSize: 10,
              throwOnError: false,
            }),
          }
        : b,
    ),
  }
}
export async function finish(
  c: PoolClient,
  delivery: number,
  w: Work,
  t: Attempt,
  actor: number | null,
  at: Date,
) {
  if (t.finished) return
  const qs = await questions(c, w, t)
  const files = new Set(
    (await c.query('SELECT position FROM submissions WHERE attempt=$1', [t.id])).rows.map(
      (r) => r.position,
    ),
  )
  const result = summary(
    w,
    qs.map((q, i) => assess(q, t.answers[i], files.has(i))),
  )
  await c.query('UPDATE attempts SET result=$2,finished=$3 WHERE id=$1 AND finished IS NULL', [
    t.id,
    result,
    at,
  ])
  await history(c, delivery, actor, actor ? 'Сдача' : 'Таймер', t.candidate, {
    attempt: t.id,
    points: result.points,
  })
}
export async function expire(c: PoolClient) {
  const rows =
    await c.query(`SELECT t.*,d.id delivery,v.data FROM attempts t JOIN candidates s ON s.id=t.candidate JOIN deliveries d ON d.id=s.delivery JOIN bank_versions v ON v.item=d.item AND v.rev=d.rev
 WHERE finished IS NULL AND deadline<=clock_timestamp() AND d.paused IS NULL ORDER BY deadline LIMIT 25 FOR UPDATE OF t SKIP LOCKED`)
  for (const r of rows.rows) await finish(c, r.delivery, r.data, r as Attempt, null, r.deadline)
  return rows.rowCount
}
export const seats = `SELECT s.*,d.settings,d.opens,d.closes,d.paused,d.closed,d.withdrawn,d.publication,d.item,d.rev,d.load,v.data,w.login teacher,u.login,y.zone,j.name,r.grade||r.letter label,
 NOT EXISTS(SELECT FROM deliveries other WHERE other.item=d.item AND NOT other.closed AND NOT other.withdrawn AND (other.paused IS NOT NULL OR other.closes+coalesce((SELECT max(extra) FROM candidates WHERE delivery=other.id),0)*interval '1 minute'>now())) unlocked,
 NOT EXISTS(SELECT FROM candidates x WHERE x.delivery=d.id AND x.paper IS NULL AND x.status='' AND NOT EXISTS(SELECT FROM attempts z WHERE z.candidate=x.id AND z.finished IS NOT NULL AND NOT z.invalid)) complete
 FROM candidates s JOIN deliveries d ON d.id=s.delivery JOIN bank_versions v ON v.item=d.item AND v.rev=d.rev
 JOIN (${roster}) u ON u.student=s.student AND u.load=d.load JOIN accounts w ON w.id=d.creator JOIN teaching h ON h.id=d.load JOIN subjects j ON j.id=h.subject JOIN school_classes r ON r.id=h.room JOIN school_years y ON y.id=r.year`
export type Seat = {
  id: number
  delivery: number
  student: number
  variant: number
  status: string
  extra: number
  bonus: number
  selected: number
  paper?: { points: number; grade: string; percent: number; max: number; source: string }
  settings: z.infer<typeof settings> & { extension?: number }
  data: Work
  opens: Date
  closes: Date
  paused: Date | null
  closed: boolean
  publication: boolean | null
  complete: boolean
  unlocked: boolean
  login: string
  teacher: string
  label: string
  name: string
  zone: string
  version: number
}
export function aggregate(s: Seat, list: Attempt[]) {
  const valid = list.filter((t) => !t.invalid && t.result)
  if (s.paper) return { ...s.paper, pending: 0, attempt: undefined }
  const t =
    s.settings.policy === 'teacher'
      ? valid.find((x) => x.id === s.selected)
      : s.settings.policy === 'best'
        ? valid.sort((a, b) => b.result!.points - a.result!.points)[0]
        : valid.at(-1)
  if (!t) return
  const points =
    s.settings.policy === 'average'
      ? round(valid.reduce((n, x) => n + x.result!.points, 0) / valid.length)
      : t.result!.points
  return {
    ...grade(s.data, points),
    points,
    max: t.result!.max,
    pending: valid.reduce((n, x) => n + x.result!.pending, 0),
    attempt: t,
  }
}
export function status(s: Seat, list: Attempt[]) {
  const r = aggregate(s, list)
  return (
    s.status ||
    (list.some((t) => !t.finished)
      ? 'Выполняет'
      : r
        ? r.pending
          ? 'На проверке'
          : 'Проверено'
        : list.some((t) => !t.invalid)
          ? 'Завершил'
          : 'Не приступил')
  )
}
export function published(s: Seat) {
  const p = s.settings.publish
  return (
    s.publication ??
    (p === 'auto' ||
      (p === 'class' && (s.complete || s.closed)) ||
      (p === 'time' && Date.parse(s.settings.at!) <= Date.now()))
  )
}
export async function card(c: PoolClient, s: Seat, list: Attempt[]) {
  const p = s.settings,
    w = s.data,
    r = aggregate(s, list),
    v = p.visible,
    live = list.find((t) => !t.finished)
  const closes = +s.closes + s.extra * 60000,
    remaining = p.attempts + s.bonus - list.length
  const ready =
    !s.closed && !s.paused && !s.status && !s.paper && +s.opens <= Date.now() && closes > Date.now()
  const base = {
    id: s.id,
    title: p.title,
    mode: p.mode,
    teacher: s.teacher,
    subject: s.name,
    label: s.label,
    opens: s.opens,
    closes,
    zone: s.zone,
    minutes: p.minutes + s.extra + (p.extension ?? 0),
    remaining,
    ordinal: list.length + 1,
    live: live?.id,
    ready: ready && (!!live || remaining > 0),
    instruction: w.instruction,
    count:
      w.variants[
        (live?.variant ?? ((s.variant - 1 + (p.change ? list.length : 0)) % w.variants.length) + 1) - 1
      ].length,
    max: total(w.variants[0]),
    status: s.paused
      ? 'Пауза'
      : status(s, list) === 'Не приступил'
        ? ready
          ? 'Доступна'
          : +s.opens > Date.now()
            ? 'Предстоящая'
            : 'Просрочена'
        : status(s, list),
  }
  if (!r || r.pending || s.status || !published(s) || live) return base
  const t = r.attempt,
    keys = s.unlocked || p.mode === 'Тренировочная'
  const details = t
    ? (await questions(c, w, t)).map((q, i) => ({
        title: q.title,
        answer: v.includes('answers') ? t.answers[i] : undefined,
        mark: v.includes('errors')
          ? {
              points: v.includes('points') ? t.result!.marks[i].points : undefined,
              max: q.points,
              correct: t.result!.marks[i].points === q.points,
              partial: !!t.result!.marks[i].points && t.result!.marks[i].points !== q.points,
              skipped: t.result!.marks[i].skipped,
            }
          : undefined,
        comment: v.includes('comment') ? t.result!.marks[i].comment : undefined,
        key: keys && v.includes('keys') && !q.program ? (q.box ?? q.answers) : undefined,
        explanation: keys && v.includes('explanation') && !q.program ? q.explanation : undefined,
      }))
    : []
  return {
    ...base,
    result: {
      grade: v.includes('grade') ? r.grade : undefined,
      points: v.includes('points') ? r.points : undefined,
      percent: v.includes('percent') ? round(r.percent) : undefined,
      details,
    },
  }
}

const entry = z.strictObject({
  value: z.union([
    z.array(z.string().max(60000)).max(100),
    z.strictObject({ x: z.number(), y: z.number() }),
  ]),
  flag: z.boolean().optional(),
  language: z.string().max(40).optional(),
})
const request = z.object({
  op: z.enum(['start', 'resume', 'save', 'submit', 'upload', 'pulse']),
  seat: id,
  attempt: id.optional(),
  ordinal: id.optional(),
  version: z.int().nonnegative().optional(),
  position: z.int().nonnegative().optional(),
  answer: entry.optional(),
  file: z.string().max(2800000).optional(),
})
export async function play(c: PoolClient, a: Actor, input: unknown) {
  requireAccess(a.roles.includes('Student'))
  const d = request.parse(input)
  const s = (await one(
    c,
    `SELECT s.*,d.settings,d.opens,d.closes,d.paused,d.closed,v.data
 FROM candidates s JOIN deliveries d ON d.id=s.delivery JOIN bank_versions v ON v.item=d.item AND v.rev=d.rev
 JOIN (${roster}) u ON u.student=s.student AND u.load=d.load
 WHERE s.id=$1 AND s.student=$2 AND NOT d.withdrawn FOR SHARE OF d FOR UPDATE OF s`,
    [d.seat, a.id],
  )) as Seat
  const p = s.settings,
    w = s.data
  const list = (
    await c.query<Attempt>('SELECT * FROM attempts WHERE candidate=$1 ORDER BY ordinal FOR UPDATE', [
      s.id,
    ])
  ).rows
  let t =
    d.op === 'start' ? list.find((x) => x.ordinal === d.ordinal) : list.find((x) => x.id === d.attempt)
  const now = Date.now(),
    end = +s.closes + s.extra * 60000
  if (t && !t.finished && d.op === 'pulse' && (s.paused || +t.deadline > now)) {
    await c.query('UPDATE attempts SET activity=clock_timestamp() WHERE id=$1', [t.id])
    return { now, paused: s.paused, deadline: t.deadline }
  }
  if (t?.finished)
    return { accepted: !t.invalid, ended: true, expired: d.op === 'save' || d.op === 'upload' }
  check(
    !s.status && !s.paper && !s.closed && !s.paused && now >= +s.opens,
    'Работа недоступна или приостановлена',
  )
  if (!t && d.op === 'start') {
    check(
      d.ordinal === list.length + 1 &&
        list.length < p.attempts + s.bonus &&
        !list.some((x) => !x.finished) &&
        now < end,
      'Обновите список попыток',
    )
    const variant = ((s.variant - 1 + (p.change ? list.length : 0)) % w.variants.length) + 1
    const layout = w.variants[variant - 1].map((_, index) => ({
      index,
      seed: p.shuffle ? randomInt(1, 2147483647) : undefined,
    }))
    if (p.shuffle)
      for (let i = layout.length - 1; i > 0; i--) {
        const j = randomInt(i + 1)
        ;[layout[i], layout[j]] = [layout[j], layout[i]]
      }
    t = (await one(
      c,
      'INSERT INTO attempts(candidate,ordinal,variant,layout,deadline) VALUES($1,$2,$3,$4,$5) RETURNING *',
      [
        s.id,
        d.ordinal,
        variant,
        JSON.stringify(layout),
        new Date(Math.min(end, now + (p.minutes + s.extra + (p.extension ?? 0)) * 60000)),
      ],
    )) as Attempt
    await history(c, s.delivery, a.id, 'Начало', s.id, { attempt: t.id })
  }
  requireAccess(t && !t.invalid)
  if (+t.deadline <= now) {
    await finish(c, s.delivery, w, t, null, t.deadline)
    return { accepted: true, ended: true, expired: d.op === 'save' || d.op === 'upload' }
  }
  if (d.op === 'start' || d.op === 'resume')
    return {
      furthest: t.furthest,
      id: t.id,
      version: t.version,
      deadline: t.deadline,
      now,
      answers: t.answers,
      questions: (await withMedia(c, s.delivery, await questions(c, w, t))).map(publicQuestion),
      skip: p.skip,
      back: p.back,
      formats: p.formats,
      files: (await c.query('SELECT position,format FROM submissions WHERE attempt=$1', [t.id])).rows,
    }
  const i = d.position
  const hash = d.op === 'upload' && d.file ? createHash('sha256').update(d.file).digest('hex') : null
  if (
    hash &&
    i !== undefined &&
    (
      await c.query('SELECT FROM submissions WHERE attempt=$1 AND position=$2 AND request_hash=$3', [
        t.id,
        i,
        hash,
      ])
    ).rowCount
  )
    return { version: t.version }
  if (d.version !== t.version) {
    if (
      d.op === 'save' &&
      i !== undefined &&
      d.version === t.version - 1 &&
      JSON.stringify(entry.parse(t.answers[i] ?? { value: [] })) === JSON.stringify(d.answer)
    )
      return { version: t.version }
    throw new Problem(409, 'Версия изменилась. Откройте серверную копию.')
  }
  if (d.op === 'submit') {
    if (!p.skip) {
      const files = new Set(
        (await c.query('SELECT position FROM submissions WHERE attempt=$1', [t.id])).rows.map(
          (r) => r.position,
        ),
      )
      const answers = t.answers
      check(
        t.layout.every((_, j) => files.has(j) || filled(answers[j])),
        'Ответьте на все вопросы',
      )
    }
    await finish(c, s.delivery, w, t, a.id, new Date(now))
    return { accepted: true }
  }
  check(i !== undefined && t.layout[i], 'Выберите вопрос')
  check(p.back || i >= t.furthest, 'Возврат запрещён')
  if (!p.skip && i > 0) {
    const files = new Set(
      (await c.query('SELECT position FROM submissions WHERE attempt=$1', [t.id])).rows.map(
        (r) => r.position,
      ),
    )
    const answers = t.answers
    check(
      t.layout.slice(0, i).every((_, j) => files.has(j) || filled(answers[j])),
      'Сначала ответьте на предыдущие вопросы',
    )
  }
  const [q] = await questions(c, w, { ...t, layout: [t.layout[i]] })
  if (d.op === 'upload') {
    check(q.mode === 'file' && d.file, 'Ожидается файл')
    await upload(c, t.id, i, d.file, p.formats, hash!)
  } else {
    check(d.answer, 'Нет ответа')
    validateEntry(q, d.answer)
    t.answers[i] = d.answer
  }
  check(Buffer.byteLength(JSON.stringify(t.answers)) <= 2000000, 'Ответы превышают 2 МБ')
  const changed = await c.query(
    'UPDATE attempts SET answers=$2,furthest=greatest(furthest,$3),version=version+1,activity=clock_timestamp() WHERE id=$1 AND deadline>clock_timestamp() RETURNING version',
    [t.id, t.answers, i],
  )
  check(changed.rowCount, 'Срок истёк')
  const training = p.mode === 'Тренировочная' && filled(t.answers[i])
  return {
    version: t.version + 1,
    key: training && p.visible.includes('keys') && !q.program ? (q.box ?? q.answers) : undefined,
    explanation: training && p.visible.includes('explanation') && !q.program ? q.explanation : undefined,
  }
}

function filled(e?: Entry) {
  return !!e && (!Array.isArray(e.value) || e.value.some((v) => v.trim()))
}
async function upload(
  c: PoolClient,
  attempt: number,
  i: number,
  file: string,
  allowed: string[],
  hash: string,
) {
  let content = Buffer.from(file, 'base64'),
    format = 'txt'
  check(content.length && content.length <= 2097152, 'Лимит 2 МиБ')
  if (file.startsWith('iVBOR') || file.startsWith('/9j/') || file.startsWith('UklG')) {
    try {
      const img = sharp(content, { limitInputPixels: 8000000, failOn: 'warning' })
      const meta = await img.metadata()
      check(!meta.pages && ['png', 'jpeg', 'webp'].includes(meta.format), 'Формат')
      format = meta.format
      content = Buffer.from(await img.rotate().toBuffer())
    } catch {
      throw new Problem(400, 'Недопустимое фото')
    }
  } else {
    const text = content.toString()
    if (/^solid\s/.test(text)) {
      validateSTL(text)
      format = 'stl'
    }
    check(
      Buffer.from(text).equals(content) &&
        !/[\p{Cc}]/u.test(text.replace(/[\t\r\n]/g, '')) &&
        !/^\s*(MZ|#!|%PDF|PK|<)/i.test(text),
      'Нужен обычный текст UTF-8 или фото',
    )
  }
  check(allowed.includes(format) && content.length <= 2097152, 'Формат запрещён или превышен лимит')
  const disk = await statfs('.')
  check(disk.bavail * disk.bsize > 128 * 1024 ** 2, 'Мало свободного места')
  await c.query('SELECT pg_advisory_xact_lock(394192)')
  const size = await one(
    c,
    'SELECT sum(octet_length(content)) bytes,count(*) FILTER(WHERE attempt=$1) n FROM submissions',
    [attempt],
  )
  check(Number(size.bytes) + content.length <= 512 * 1024 ** 2 && Number(size.n) < 5, 'Исчерпана квота')
  check(
    (
      await c.query('INSERT INTO submissions VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [
        attempt,
        i,
        format,
        content,
        hash,
      ])
    ).rowCount,
    'Файл уже принят',
  )
}

// Узкий текстовый профиль STL. Только нормаль и ровно три вершины на грань.
export function validateSTL(text: string) {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .map((x) => x.trim())
  const error = 'Проверьте грани ASCII STL'
  check(lines.length >= 9 && lines.length <= 140002 && (lines.length - 2) % 7 === 0, error)
  check(
    /^solid(?: [a-z0-9_. -]{1,80})?$/i.test(lines[0]) &&
      /^endsolid(?: [a-z0-9_. -]{1,80})?$/i.test(lines.at(-1)!),
    error,
  )
  const triple = (line: string, prefix: string) => {
    check(line.startsWith(prefix), error)
    const values = line.slice(prefix.length).trim().split(/\s+/)
    check(
      values.length === 3 &&
        values.every(
          (x) =>
            x.length <= 32 &&
            /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(x) &&
            Number.isFinite(Number(x)),
        ),
      error,
    )
  }
  for (let i = 1; i < lines.length - 1; i += 7) {
    triple(lines[i], 'facet normal ')
    check(
      lines[i + 1] === 'outer loop' && lines[i + 5] === 'endloop' && lines[i + 6] === 'endfacet',
      error,
    )
    for (let j = 2; j <= 4; j++) triple(lines[i + j], 'vertex ')
  }
}
