import { z } from 'zod'
import type { PoolClient } from 'pg'
import { owner, type Actor, event, digest } from '../auth/access.ts'
import { id, editable, one, requireAccess } from '../education/school.ts'
import { Problem } from '../core/config.ts'
import { question, validate, check, tools, type Question } from './model.ts'
import { work, verifyWork, total } from './builder.ts'
import sharp from 'sharp'
export const state = z.enum(['ready', 'draft', 'archive', 'trash'])
const kind = z.enum(['question', 'work'])
export function teacher(a: Actor) {
  requireAccess(owner(a) || a.roles.includes('Teacher'))
}
export async function read(
  c: PoolClient,
  a: Actor,
  key: number,
  rev?: number,
  right: 'view' | 'copy' | 'edit' | 'manage' = 'view',
) {
  teacher(a)
  const b = await one(
    c,
    'SELECT * FROM bank_items WHERE id=$1' +
      (right === 'edit' || right === 'manage' ? ' FOR UPDATE' : ''),
    [key],
  )
  const mine = owner(a) || a.id === b.author
  requireAccess(
    mine ||
      ((b.shared || b.audience === a.id) &&
        !['trash', 'archive'].includes(b.state) &&
        (!rev || rev === b.rev) &&
        (right === 'view' || (right === 'edit' && b.can_edit) || (right === 'copy' && b.can_copy))),
  )
  const v = await one(c, 'SELECT * FROM bank_versions WHERE item=$1 AND rev=$2', [key, rev || b.rev])
  return { ...b, ...v, mine }
}
export async function images(q: Question) {
  const data = [
    ...q.blocks.filter((b) => b.tool === 'image').map((b) => b.value),
    ...q.options.filter((o) => q.mode === 'picture' || o.startsWith('data:')),
  ]
  check(data.length <= 12, 'До 12 изображений')
  for (const value of data) {
    check(
      /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value),
      'Нужно фото PNG, WebP или JPEG',
    )
    const bytes = Buffer.from(value.split(',')[1], 'base64')
    try {
      const img = sharp(bytes, { limitInputPixels: 8000000, failOn: 'warning' })
      const meta = await img.metadata()
      check(value.startsWith('data:image/' + meta.format + ';') && !meta.pages, 'Формат фото')
      await img.resize(10).png().toBuffer()
    } catch {
      throw new Problem(400, 'Недопустимое изображение')
    }
  }
}
export const fingerprint = (q: Question) =>
  digest(
    JSON.stringify([
      q.title.trim().toLowerCase(),
      q.mode,
      q.blocks.map((b) => [b.tool, b.value, b.caption, b.markers]),
      q.options,
    ]),
  )
const saveInput = z.object({
  id: id.optional(),
  rev: id.optional(),
  load: id,
  kind,
  state,
  data: z.unknown(),
})
export async function save(c: PoolClient, a: Actor, input: unknown, batch?: string) {
  teacher(a)
  const d = saveInput.parse(input),
    old = d.id ? await read(c, a, d.id, undefined, 'edit') : null
  if (old && (d.rev !== old.rev || d.kind !== old.kind))
    throw new Problem(409, 'Редакция изменилась. Откройте свежую версию в другой вкладке')
  if (old && !old.mine) requireAccess(old.load === d.load && ['ready', 'draft'].includes(d.state))
  const l = await editable(c, a, d.load),
    author = old?.author ?? a.id
  if (author !== a.id)
    requireAccess(
      l.teacher === author || l.editors.includes(author) || (old.load === d.load && owner(a)),
    )
  check(d.state === 'ready' || d.state === 'draft', 'Для архива и корзины используйте смену статуса')
  const ready = d.state === 'ready'
  let mode: string,
    level = 0,
    points: number,
    hash = null,
    data
  if (d.kind === 'question') {
    const q = question.parse(d.data)
    validate(
      q,
      ready,
      (await c.query('SELECT tool FROM bank_tools WHERE NOT enabled')).rows.map((r) => r.tool),
    )
    await images(q)
    data = q
    mode = q.mode
    level = q.level
    points = q.points
    hash = fingerprint(q)
  } else {
    const w = work.parse(d.data)
    // Соавтор не должен подбирать номера закрытых вопросов владельца.
    if (old && !old.mine) {
      const granted = new Set(
        work
          .parse(old.data)
          .variants.flat()
          .map((r) => r.id + ':' + r.rev),
      )
      requireAccess(w.variants.flat().every((r) => granted.has(r.id + ':' + r.rev)))
    }
    await verifyWork(c, w, author, l.subject, ready)
    data = w
    mode = w.mode
    points = total(w.variants[0])
  }
  if (data.lesson)
    check(
      l.lessons.some((x: { number: number }) => x.number === data.lesson),
      'Урок отсутствует в КТП',
    )
  check(Buffer.byteLength(JSON.stringify(data)) <= 2000000, 'Карточка превышает 2 МБ')
  const params = [
    d.load,
    l.subject,
    data.title,
    data.section,
    data.topics,
    [...data.tags, ...data.subtopics],
    mode,
    level,
    points,
    d.state,
    hash,
  ]
  const row = old
    ? await one(
        c,
        'UPDATE bank_items SET load=$1,subject=$2,title=$3,section=$4,topics=$5,tags=$6,mode=$7,level=$8,points=$9,state=$10,fingerprint=$11,rev=rev+1,updated=now() WHERE id=$12 RETURNING id,rev',
        [...params, d.id],
      )
    : await one(
        c,
        'INSERT INTO bank_items(load,subject,title,section,topics,tags,mode,level,points,state,fingerprint,author,kind,batch) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id,rev',
        [...params, author, d.kind, batch || null],
      )
  await c.query('INSERT INTO bank_versions(item,rev,editor,load,state,data) VALUES($1,$2,$3,$4,$5,$6)', [
    row.id,
    row.rev,
    a.id,
    d.load,
    d.state,
    data,
  ])
  await event(c, a.id, 'Банк · ' + d.kind, row.id)
  return { id: Number(row.id), rev: Number(row.rev) }
}
export async function list(c: PoolClient, a: Actor, input: unknown) {
  teacher(a)
  const d = z
    .object({
      kind,
      subject: z.string().default(''),
      query: z.string().max(200).default(''),
      mode: z.string().default(''),
      level: z.coerce.number().int().min(0).max(3).default(0),
      state: z.union([state, z.literal('')]).default(''),
      page: id.default(1),
      order: z.enum(['title', 'updated', 'level']).default('updated'),
      scope: z.enum(['mine', 'others', 'all']).default('mine'),
      load: z.coerce.number().int().min(0).default(0),
    })
    .parse(input)
  return (
    await c.query(
      `SELECT id,author,load,title,subject,section,topics,mode,points,level,rev,state,updated,batch FROM bank_items WHERE kind=$1 AND ($2='' OR subject=$2) AND ($3='' OR strpos(lower(title||' '||section||' '||array_to_string(topics||tags,' ')),lower($3))>0) AND ($4='' OR mode=$4) AND ($5=0 OR level=$5) AND (CASE WHEN $6='' THEN state NOT IN ('trash','archive') ELSE state=$6 END) AND (author=$7 AND $8<>'others' OR author<>$7 AND $8<>'mine' AND ($9 OR (state NOT IN ('trash','archive') AND (shared OR audience=$7)))) AND ($10=0 OR load=$10) ORDER BY ${d.order === 'updated' ? 'updated DESC' : d.order},id DESC LIMIT 25 OFFSET $11`,
      [
        d.kind,
        d.subject,
        d.query,
        d.mode,
        d.level,
        d.state,
        a.id,
        d.scope,
        owner(a),
        d.load,
        25 * (d.page - 1),
      ],
    )
  ).rows
}
export async function configure(c: PoolClient, a: Actor, input: unknown) {
  requireAccess(owner(a))
  const d = z
    .object({ tool: z.string(), enabled: z.boolean(), recommended: z.array(z.string()).max(200) })
    .parse(input)
  check(Object.hasOwn(tools, d.tool), 'Неизвестный инструмент')
  check(
    (await c.query('SELECT id FROM subjects WHERE id=ANY($1)', [d.recommended])).rowCount ===
      d.recommended.length,
    'Проверьте предметы',
  )
  await c.query(
    'INSERT INTO bank_tools VALUES($1,$2,$3) ON CONFLICT(tool) DO UPDATE SET enabled=excluded.enabled,recommended=excluded.recommended',
    [d.tool, d.enabled, d.recommended],
  )
  return { ok: true }
}
