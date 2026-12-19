import type { PoolClient } from 'pg'
import type { Actor } from '../auth/access.ts'
import { open } from '../users/vault.ts'
import { one, requireAccess, id } from '../education/school.ts'
import { teacher } from './store.ts'
import { check } from './model.ts'
import { z } from 'zod'
import {
  aggregate,
  withMedia,
  allowedLoads,
  assign,
  card,
  finish,
  history,
  play,
  questions,
  roster,
  seats,
  status,
  summary,
  type Seat,
  type Attempt,
} from './delivery.ts'
import { round } from './grading.ts'
import { grade, total } from './builder.ts'
import { randomUUID } from 'node:crypto'
import { readTables } from '../education/files.ts'

async function group(c: PoolClient, a: Actor, key: number) {
  teacher(a)
  const d = await one(
    c,
    `SELECT d.*,l.label,l.name FROM deliveries d JOIN (${allowedLoads}) l ON l.id=d.load WHERE d.creator=$1 AND d.id=$2 FOR UPDATE OF d`,
    [a.id, key],
  )
  const rows = (await c.query<Seat>(seats + ' WHERE d.id=$1 ORDER BY u.login', [key])).rows
  const attempts = (
    await c.query<Attempt>('SELECT * FROM attempts WHERE candidate=ANY($1) ORDER BY ordinal', [
      rows.map((r) => r.id),
    ])
  ).rows
  return { d, rows, attempts }
}
type Group = Awaited<ReturnType<typeof group>>
export async function register(c: PoolClient, g: Group) {
  const profiles = (
    await c.query('SELECT account,payload FROM profiles WHERE account=ANY($1)', [
      g.rows.map((s) => s.student),
    ])
  ).rows
  return g.rows.map((s, i) => {
    const list = g.attempts.filter((t) => t.candidate === s.id),
      state = status(s, list)
    const r = ['Проверено', 'На проверке'].includes(state) ? aggregate(s, list) : undefined,
      t = s.paper ? undefined : (r?.attempt ?? list.filter((x) => !x.invalid).at(-1))
    const marks = t?.result?.marks
    const right = marks?.filter(
      (m, i) => m.points === s.data.variants[t!.variant - 1][t!.layout[i].index].points,
    ).length
    const partial = marks?.filter((m) => m.points && m.points > 0).length
    const payload = profiles.find((p) => p.account === s.student)?.payload
    const info = payload ? JSON.parse(open('profile' + s.student, payload)) : {}
    const fio = [info.surname, info.name, info.middle].filter(Boolean).join(' ') || s.login
    return {
      '№': i + 1,
      ФИО: fio,
      Логин: s.login,
      Класс: s.label,
      Параллель: s.label.match(/^\d+/)?.[0],
      Предмет: s.name,
      Работа: s.settings.title,
      Тема: s.data.topics.join(', ') || s.data.title,
      Раздел: s.data.section,
      Режим: s.settings.mode,
      Дата: s.opens.toLocaleDateString('ru', { timeZone: s.zone }),
      Вариант: t?.variant ?? s.variant,
      Статус: state,
      Начало: t?.started.toISOString(),
      Конец: t?.finished?.toISOString(),
      Секунды: t?.finished
        ? Math.round((+t.finished - +t.started - Number(t.paused_ms)) / 1000)
        : undefined,
      Попытки: list.length,
      Баллы: r?.points,
      Максимум: total(s.data.variants[0]),
      Процент: r ? round(r.percent) : undefined,
      Оценка: r && !r.pending ? r.grade : undefined,
      Верно: right,
      Частично: marks ? partial! - right! : undefined,
      Неверно: marks?.filter((m) => m.points === 0 && !m.skipped).length,
      Пропущено: t?.result?.skipped,
      Проверить: t?.result?.pending,
      Комментарий: t?.result?.marks
        .map((m) => m.comment)
        .filter(Boolean)
        .join(' · '),
      Источник: s.paper?.source ?? (t ? 'Сайт' : ''),
      Ответов: t
        ? Object.values(t.answers).filter(
            (e) => !Array.isArray(e.value) || e.value.some((v) => v.trim()),
          ).length
        : 0,
      Осталось:
        t && !t.finished
          ? Math.max(0, Math.ceil((+t.deadline - +(s.paused ?? new Date())) / 1000))
          : undefined,
      Активность: t?.activity.toISOString(),
      Связь:
        t && !t.finished
          ? Date.now() - t.activity.getTime() < 60000
            ? 'Недавно в сети'
            : 'Нет данных'
          : undefined,
      ID: s.id,
    }
  })
}
type Row = Awaited<ReturnType<typeof register>>[number]
export function stats(rows: Row[]) {
  const done = rows.filter((r) => r.Статус === 'Проверено'),
    grades = done.map((r) => Number(r.Оценка)).filter(Number.isFinite)
  const mean = (v: number[]) => (v.length ? round(v.reduce((a, b) => a + b, 0) / v.length) : null)
  const scores = done.map((r) => r.Баллы!),
    five = grades.filter((n) => Number.isInteger(n) && n >= 2 && n <= 5)
  return {
    Назначено: rows.length,
    Проверено: done.length,
    Отсутствуют: rows.filter((r) => r.Статус === 'Отсутствовал').length,
    'Выполнение, %': rows.length ? round((100 * done.length) / rows.length) : null,
    'Средний балл': mean(scores),
    'Средняя оценка': mean(grades),
    Минимум: scores.length ? Math.min(...scores) : null,
    Максимум: scores.length ? Math.max(...scores) : null,
    'Среднее время, с': mean(done.flatMap((r) => (r.Секунды === undefined ? [] : [r.Секунды]))),
    'Успеваемость, %': mean(five.map((n) => (n >= 3 ? 100 : 0))),
    'Качество, %': mean(five.map((n) => (n >= 4 ? 100 : 0))),
    Распределение: JSON.stringify(
      Object.fromEntries(
        Array.from(new Set(done.map((r) => r.Оценка)), (k) => [
          k,
          done.filter((r) => r.Оценка === k).length,
        ]),
      ),
    ),
  }
}
export async function dashboard(c: PoolClient, a: Actor) {
  const mine = a.roles.includes('Student')
    ? (await c.query<Seat>(seats + ' WHERE s.student=$1 AND NOT d.withdrawn ORDER BY d.id DESC', [a.id]))
        .rows
    : []
  const list = (
    await c.query<Attempt>('SELECT * FROM attempts WHERE candidate=ANY($1) ORDER BY ordinal', [
      mine.map((s) => s.id),
    ])
  ).rows
  const cards = await Promise.all(
    mine.map((s) =>
      card(
        c,
        s,
        list.filter((t) => t.candidate === s.id),
      ),
    ),
  )
  const base = { account: a.id, cards }
  if (!a.roles.some((x) => ['Owner', 'Teacher'].includes(x))) return base
  const loads = (
    await c.query('SELECT id,label,subgroup,name,subject,lessons,zone FROM (' + allowedLoads + ') x', [
      a.id,
    ])
  ).rows
  const ids = loads.map((l) => l.id)
  const students = (await c.query(roster + ' AND t.id=ANY($1) ORDER BY a.login', [ids])).rows
  const works = (
    await c.query(
      `SELECT b.id,b.title,b.rev,b.subject,v.data->'minutes' minutes,v.data->'attempts' attempts,jsonb_array_length(v.data->'variants') variants FROM bank_items b JOIN bank_versions v ON v.item=b.id AND v.rev=b.rev WHERE b.author=$1 AND b.kind='work' AND b.state='ready'`,
      [a.id],
    )
  ).rows
  const groups = (
    await c.query(
      `SELECT d.*,count(s.id)::int n,count(s.id) FILTER(WHERE s.status='Отсутствовал') absent,count(t.id) started,count(*) FILTER(WHERE s.paper IS NOT NULL OR t.finished IS NOT NULL) completed,count(t.id) FILTER(WHERE (t.result->>'pending')::int>0) pending,round(avg(coalesce((s.paper->>'points')::numeric,(t.result->>'points')::numeric)) FILTER(WHERE s.status='' AND (s.paper IS NOT NULL OR t.result->>'pending'='0')),2) average FROM deliveries d JOIN candidates s ON s.delivery=d.id JOIN (${roster}) u ON u.student=s.student AND u.load=d.load LEFT JOIN LATERAL(SELECT id,finished,result FROM attempts WHERE candidate=s.id AND NOT invalid ORDER BY ordinal DESC LIMIT 1)t ON true WHERE d.creator=$1 AND d.load=ANY($2) GROUP BY d.id ORDER BY d.id DESC`,
      [a.id, ids],
    )
  ).rows
  return { ...base, loads, students, works, groups }
}
export async function service(c: PoolClient, a: Actor, input: unknown, storage?: string) {
  const d = z
    .object({
      op: z.string(),
      delivery: id.optional(),
      seat: id.optional(),
      attempt: id.optional(),
      position: z.int().nonnegative().optional(),
    })
    .passthrough()
    .parse(input)
  if (d.op === 'list') return dashboard(c, a)
  if (['start', 'save', 'resume', 'submit', 'upload', 'pulse'].includes(d.op)) return play(c, a, d)
  teacher(a)
  if (d.op === 'assign') return assign(c, a, d, storage)
  if (d.op === 'compare') return compare(c, a, d)
  const g = await group(c, a, id.parse(d.delivery)),
    key = g.d.id
  if (d.op === 'report') {
    const rows = await register(c, g)
    const history = (
      await c.query(
        `SELECT * FROM (SELECT DISTINCT ON (coalesce(batch::text,id::text)) action,actor,stamp,batch,id,CASE WHEN action='Проверка' THEN detail END AS change FROM delivery_history WHERE delivery=$1 ORDER BY coalesce(batch::text,id::text),id DESC) h ORDER BY id DESC LIMIT 100`,
        [key],
      )
    ).rows
    return {
      rows,
      stats: stats(rows),
      history,
      items: questionStats(g),
      refs: g.rows[0]?.data.variants.flat() ?? [],
    }
  }
  const s = g.rows.find((r) => r.id === d.seat),
    t = g.attempts.find((t) => t.candidate === s?.id && t.id === d.attempt)
  if (d.seat) requireAccess(s)
  if (d.op === 'review') {
    requireAccess(s)
    const attempts = []
    for (const t of g.attempts.filter((x) => x.candidate === s.id && x.finished && !x.invalid)) {
      const files = (await c.query('SELECT position,format FROM submissions WHERE attempt=$1', [t.id]))
        .rows
      attempts.push({
        ...t,
        refs: t.layout.map((o) => s.data.variants[t.variant - 1][o.index]),
        questions: await withMedia(c, key, await questions(c, s.data, t)),
        files,
      })
    }
    return attempts
  }
  if (d.op === 'mark') {
    requireAccess(s && t?.result && !t.invalid && d.position !== undefined)
    const m = t.result.marks[d.position],
      q = (await questions(c, s.data, t))[d.position]
    const { points, comment, note, reason, version, rubric } = z
      .object({
        rubric: z.array(z.number().min(0).multipleOf(0.01)).max(40).optional(),
        points: z.number().min(0).multipleOf(0.01),
        comment: z.string().max(2000),
        note: z.string().max(2000),
        reason: z.string().trim().max(500),
        version: z.int(),
      })
      .parse(d)
    check(m && points <= q.points && version === t.version, 'Проверьте баллы и версию')
    if (rubric) {
      check(
        rubric.length === q.criteria.length && rubric.every((v, i) => v <= q.criteria[i].points),
        'Проверьте баллы критериев',
      )
      const maximum = q.criteria.reduce((n, x) => n + x.points, 0)
      check(
        maximum > 0 && round((q.points * rubric.reduce((n, x) => n + x, 0)) / maximum) === points,
        'Итог не совпадает с критериями',
      )
    }
    check(m.points === null || points === m.points || reason, 'Укажите причину пересмотра')
    await history(c, key, a.id, 'Проверка', s.id, {
      attempt: t.id,
      index: d.position,
      old: m.points,
      points,
      reason,
    })
    Object.assign(m, {
      points,
      comment,
      note,
      rubric,
      reviewed: true,
      skipped: m.skipped && points === 0,
    })
    const result = summary(s.data, t.result.marks)
    await c.query('UPDATE attempts SET result=$2,version=version+1 WHERE id=$1', [t.id, result])
    return { result, version: t.version + 1 }
  }
  if (d.op === 'file') {
    requireAccess(t && t.finished && !t.invalid)
    return one(c, 'SELECT content,format FROM submissions WHERE attempt=$1 AND position=$2', [
      t.id,
      d.position,
    ])
  }
  return manage(c, a, g, d)
}
const breakdown = z.enum([
  'Класс',
  'Параллель',
  'Предмет',
  'Тема',
  'Раздел',
  'Вариант',
  'Дата',
  'Работа',
])
async function compare(c: PoolClient, a: Actor, input: unknown) {
  const d = z.object({ deliveries: z.array(id).min(1).max(40), by: breakdown }).parse(input)
  const sets = new Map<string, Row[]>()
  for (const key of [...new Set(d.deliveries)].sort((a, b) => a - b)) {
    const g = await group(c, a, key)
    for (const row of await register(c, g)) {
      const k = JSON.stringify([row.Режим, row[d.by]])
      const list = sets.get(k) ?? []
      list.push(row)
      sets.set(k, list)
    }
  }
  return Array.from(sets.values(), (list) => ({
    Режим: list[0].Режим,
    [d.by]: list[0][d.by],
    ...stats(list),
  }))
}
export async function exportRows(c: PoolClient, a: Actor, input: unknown) {
  const d = z
    .object({
      deliveries: z.array(id).min(1).max(40),
      columns: z.array(z.string()).min(1).max(40),
      ids: z.array(id).max(5000).optional(),
      format: z.enum(['csv', 'xlsx', 'pdf', 'json']),
      analytics: z.boolean().default(false),
      by: breakdown.optional(),
      items: z.boolean().default(false),
    })
    .parse(input)
  const rows: Record<string, unknown>[] = []
  if (d.by) {
    rows.push(...(await compare(c, a, d)))
    for (const key of new Set(d.deliveries)) await history(c, key, a.id, 'Экспорт сравнения')
  } else
    for (const key of [...new Set(d.deliveries)].sort((a, b) => a - b)) {
      const g = await group(c, a, key),
        list = (await register(c, g)).filter((r) => !d.ids || d.ids.includes(r.ID))
      rows.push(
        ...(d.items
          ? questionStats(g)
          : d.analytics
            ? [{ Работа: g.d.settings.title, Класс: g.d.label, ...stats(list) }]
            : list),
      )
      await history(c, key, a.id, 'Экспорт')
    }
  check(rows.length && d.columns.every((k) => Object.hasOwn(rows[0], k)), 'Выберите строки и столбцы')
  if (d.ids && !d.analytics && !d.items && !d.by)
    rows.sort((a, b) => d.ids!.indexOf(Number(a.ID)) - d.ids!.indexOf(Number(b.ID)))
  const matrix = [d.columns, ...rows.map((r) => d.columns.map((k) => String(r[k] ?? '')))]
  return { format: d.format, matrix }
}

async function manage(c: PoolClient, a: Actor, g: Group, input: unknown) {
  const d = z
    .object({
      op: z.string(),
      seat: id.optional(),
      attempt: id.optional(),
      minutes: id.max(1440).optional(),
      reason: z.string().trim().max(500).default(''),
      status: z
        .enum(['', 'Отсутствовал', 'Освобождён', 'Требуется повторная сдача', 'Техническая проблема'])
        .optional(),
    })
    .parse(input)
  const key = g.d.id,
    s = g.rows.find((r) => r.id === d.seat),
    t = g.attempts.find((r) => r.id === d.attempt && r.candidate === s?.id)
  const active = (
    await c.query<Attempt>(
      'SELECT t.* FROM attempts t JOIN candidates s ON t.candidate=s.id WHERE s.delivery=$1 AND finished IS NULL FOR UPDATE OF t',
      [key],
    )
  ).rows
  const now = new Date()
  for (const live of active)
    if ((!g.d.paused && live.deadline <= now) || ['close', 'withdraw'].includes(d.op)) {
      const seat = g.rows.find((r) => r.id === live.candidate)
      if (seat) await finish(c, key, seat.data, live, null, new Date(Math.min(+live.deadline, +now)))
    }
  switch (d.op) {
    case 'publish':
    case 'revoke':
      await c.query('UPDATE deliveries SET publication=$2 WHERE id=$1', [key, d.op === 'publish'])
      break
    case 'open':
      check(+g.d.closes > +now, 'Сначала продлите срок')
      await c.query('UPDATE deliveries SET opens=$2,closed=false,withdrawn=false WHERE id=$1', [
        key,
        now,
      ])
      break
    case 'close':
    case 'withdraw':
      await c.query('UPDATE deliveries SET closed=true,withdrawn=$2,paused=NULL WHERE id=$1', [
        key,
        d.op === 'withdraw',
      ])
      break
    case 'pause':
      check(!g.d.paused && !g.d.closed && g.d.closes > now, 'Нельзя приостановить')
      await c.query('UPDATE deliveries SET paused=$2 WHERE id=$1', [key, now])
      break
    case 'continue': {
      check(g.d.paused, 'Нет паузы')
      const ms = +now - +g.d.paused
      await c.query(
        "UPDATE deliveries SET paused=NULL,closes=closes+$2*interval '1 millisecond' WHERE id=$1",
        [key, ms],
      )
      await c.query(
        "UPDATE attempts SET deadline=deadline+$2*interval '1 millisecond',paused_ms=paused_ms+$2::bigint WHERE candidate IN (SELECT id FROM candidates WHERE delivery=$1) AND finished IS NULL",
        [key, ms],
      )
      break
    }
    case 'extend': {
      check(d.minutes, 'Задайте минуты')
      if (s) await c.query('UPDATE candidates SET extra=extra+$2 WHERE id=$1', [s.id, d.minutes])
      else
        await c.query(
          "UPDATE deliveries SET settings=jsonb_set(settings,'{extension}',to_jsonb(coalesce((settings->>'extension')::int,0)+$2::int)),closes=closes+$2*interval '1 minute' WHERE id=$1",
          [key, d.minutes],
        )
      await c.query(
        "UPDATE attempts SET deadline=deadline+$2*interval '1 minute' WHERE candidate IN (SELECT id FROM candidates WHERE delivery=$1 AND ($3::int IS NULL OR id=$3)) AND finished IS NULL",
        [key, d.minutes, d.seat],
      )
      break
    }
    case 'retry':
    case 'status': {
      requireAccess(s)
      check(!active.some((x) => x.candidate === s.id), 'Попытка продолжается')
      if (d.op === 'retry') check(d.reason, 'Нужна причина')
      await c.query('UPDATE candidates SET status=$2,bonus=bonus+$3,version=version+1 WHERE id=$1', [
        s.id,
        d.status ?? '',
        d.op === 'retry' ? 1 : 0,
      ])
      break
    }
    case 'choose':
    case 'invalidate': {
      requireAccess(t && s && !t.invalid)
      if (d.op === 'choose') {
        check(t.finished, 'Не завершено')
        await c.query('UPDATE candidates SET selected=$2 WHERE id=$1', [s.id, t.id])
      } else {
        check(d.reason, 'Укажите причину')
        await c.query('UPDATE attempts SET invalid=true,finished=coalesce(finished,now()) WHERE id=$1', [
          t.id,
        ])
      }
      break
    }
    default:
      return paper(c, a, g, input)
  }
  await history(c, key, a.id, d.op, s?.id, d)
  return { ok: true }
}
async function paper(c: PoolClient, a: Actor, g: Group, input: unknown) {
  const d = z
    .object({
      op: z.enum(['paper', 'preview', 'import', 'undo']),
      batch: z.uuid().optional(),
      file: z.string().max(2800000).optional(),
      format: z.enum(['csv', 'xlsx']).optional(),
      page: z.int().nonnegative().default(0),
      login: z.int().nonnegative().default(0),
      score: z.int().nonnegative().default(1),
      marks: z.boolean().default(false),
      replace: z.boolean().default(false),
      values: z
        .array(z.object({ seat: id, value: z.string().max(40) }))
        .max(500)
        .optional(),
    })
    .parse(input)
  const key = g.d.id
  if (d.op === 'undo') {
    const rows = (
      await c.query(
        "SELECT candidate,detail FROM delivery_history WHERE delivery=$1 AND batch=$2 AND action IN ('paper','import')",
        [key, d.batch],
      )
    ).rows
    check(rows.length, 'Партия не найдена')
    for (const r of rows) {
      requireAccess(g.rows.some((s) => s.id === r.candidate))
      check(
        (
          await c.query('UPDATE candidates SET paper=$2,version=version+1 WHERE id=$1 AND version=$3', [
            r.candidate,
            r.detail.before,
            r.detail.version,
          ])
        ).rowCount,
        'Есть более поздние изменения',
      )
    }
    await history(c, key, a.id, 'Отмена', null, {}, d.batch)
    return { ok: true }
  }
  let values = d.values,
    pages = 0,
    header: string[] = []
  if (d.op !== 'paper') {
    check(d.file && d.format, 'Выберите файл')
    const tables = await readTables(Buffer.from(d.file, 'base64'), d.format)
    pages = tables.length
    const rows = tables[d.page]
    check(rows?.length && rows.length <= 501, 'Проверьте лист и число строк')
    header = rows[0]
    values = rows
      .slice(1)
      .filter((r) => r[d.score]?.trim())
      .map((r) => {
        const found = g.rows.filter((s) => s.login === r[d.login])
        check(found.length === 1, 'Логин не найден или неоднозначен')
        return { seat: found[0].id, value: r[d.score] }
      })
  }
  check(
    values?.length && new Set(values.map((v) => v.seat)).size === values.length,
    'Пустая партия или повторы',
  )
  const batch = randomUUID(),
    preview = []
  for (const v of values) {
    const s = g.rows.find((s) => s.id === v.seat)
    requireAccess(s)
    check(
      !s.status && !g.attempts.some((t) => t.candidate === s.id && !t.invalid),
      'Уже есть электронная работа или особый статус',
    )
    const max = total(s.data.variants[0]),
      threshold = s.data.scale.filter((x) => x.grade === v.value)
    if (d.marks) check(threshold.length === 1, 'Оценка вне шкалы')
    const points = d.marks ? Math.ceil(max * threshold[0].from) / 100 : Number(v.value.replace(',', '.'))
    check(d.marks || /^\d+([.,]\d{1,2})?$/.test(v.value), 'Проверьте число')
    const result = {
      ...grade(s.data, points),
      points,
      max,
      source: d.op === 'paper' ? 'Бумага' : 'Импорт',
    }
    check(!d.marks || result.grade === v.value, 'Порог недостижим')
    preview.push({ login: s.login, points, grade: result.grade, replace: !!s.paper })
    if (d.op === 'preview') continue
    check(!s.paper || d.replace, 'Подтвердите замену')
    await c.query('UPDATE candidates SET paper=$2,version=version+1 WHERE id=$1', [s.id, result])
    await history(c, key, a.id, d.op, s.id, { before: s.paper, version: s.version + 1, points }, batch)
  }
  return { preview, pages, header, batch }
}

function questionStats(g: Group) {
  const data = new Map<
    string,
    {
      title: string
      section: string
      variant: number
      count: number
      earned: number
      max: number
      skipped: number
      errors: Map<string, number>
    }
  >()
  for (const s of g.rows) {
    if (s.status || s.paper || g.attempts.some((t) => t.candidate === s.id && !t.finished)) continue
    const r = aggregate(
      s,
      g.attempts.filter((t) => t.candidate === s.id),
    )
    if (!r?.attempt || r.pending) continue
    const t = r.attempt
    t.layout.forEach((layout, i) => {
      const ref = s.data.variants[t.variant - 1][layout.index],
        m = t.result!.marks[i]
      const key = [t.variant, ref.id, ref.rev].join('.')
      const group = data.get(key) ?? {
        title: ref.title || '№ ' + ref.id,
        section: ref.section,
        variant: t.variant,
        count: 0,
        earned: 0,
        max: 0,
        skipped: 0,
        errors: new Map<string, number>(),
      }
      group.count++
      group.earned += m.points ?? 0
      group.max += ref.points
      if (m.skipped) group.skipped++
      else if (m.points !== ref.points) {
        const value = t.answers[i]?.value
        const safeChoice =
          Array.isArray(value) &&
          value.length <= 5 &&
          value.every((v) => /^(?:[1-9]\d?|Верно|Неверно)$/.test(v)) &&
          !layout.seed &&
          !ref.seed
        const reason =
          (m.points ? 'Частично' : 'Неверно') + (safeChoice ? ' (' + value.join(', ') + ')' : '')
        group.errors.set(reason, (group.errors.get(reason) ?? 0) + 1)
      }
      data.set(key, group)
    })
  }
  return Array.from(data.values(), (d) => ({
    Вариант: d.variant,
    Раздел: d.section,
    Задание: d.title,
    Ответов: d.count,
    'Успешность, %': round((100 * d.earned) / d.max),
    Пропуски: d.skipped,
    Ошибки: [...d.errors]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k, v]) => k + ' · ' + v)
      .join(', '),
  })).sort((a, b) => a['Успешность, %'] - b['Успешность, %'])
}
