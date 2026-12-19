import { z } from 'zod'
import { Problem } from '../core/config.ts'
import { id } from '../education/school.ts'
export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Problem(400, message)
}
export const modes = {
  single: 'Один ответ',
  multiple: 'Несколько ответов',
  boolean: 'Верно или неверно',
  short: 'Краткий ответ',
  number: 'Число',
  range: 'Число с погрешностью',
  essay: 'Развёрнутый ответ',
  match: 'Соответствие',
  order: 'Последовательность',
  gaps: 'Пропуски',
  select: 'Выпадающий список',
  groups: 'Категории',
  picture: 'Выбор изображения',
  area: 'Область изображения',
  table: 'Заполнение таблицы',
  trace: 'Анализ кода',
  file: 'Практическое задание',
  manual: 'Ручная проверка',
  parts: 'Подвопросы',
  media: 'Аудио или видео',
  programming: 'Написать программу',
}
// Разрешённые редакторы и способы представления выбирает только сборка.
const local = z
  .string()
  .max(512)
  .regex(/^\/(?!\/)[a-zA-Z0-9._/-]+$/)
  .refine((v) => !v.includes('..'))
function extension(
  name: string,
  description: string,
  view: string,
  schema = z.string().max(8000),
  editor = 'text',
) {
  return { name, description, view, editor, schema, version: 1, compatible: true }
}
export const registry = {
  heading: extension('Заголовок', 'Название части задания', 'heading'),
  text: extension('Текст', 'Фрагмент с сохранением строк', 'text'),
  bold: extension('Выделение', 'Акцент в условии', 'bold'),
  list: extension('Список', 'Одна строка на пункт', 'list'),
  table: extension('Таблица / таблица истинности', 'Строки с разделителем |', 'table'),
  code: extension('Код алгоритма', 'Текст с нумерацией без исполнения', 'code'),
  logic: extension('Логическое выражение', 'И, ИЛИ, НЕ, импликация и эквивалентность', 'formula'),
  radix: extension('Системы счисления', 'Запись числа с основанием в нижнем индексе', 'formula'),
  formula: extension(
    'Формула / реакция',
    'Подмножество LaTeX в MathML',
    'formula',
    z.string().max(1000),
  ),
  image: extension(
    'Чертёж, фото или карта',
    'Растровое изображение с подписью',
    'image',
    z.string().max(1500000),
    'image',
  ),
  link: extension('Материал', 'Локальная ссылка на учебный материал', 'link', local),
  media: extension('Аудио или видео', 'Локальная запись и текст для печати', 'media', local),
  area: extension(
    'Выбор области',
    'Два угла прямоугольника, доли ширины и высоты',
    'area',
    z.string(),
    'answer',
  ),
  programming: extension(
    'Написать программу',
    'Профили языков и подготовка тестов',
    'programming',
    z.string(),
    'answer',
  ),
}
export const tools = Object.fromEntries(Object.entries(registry).map(([k, t]) => [k, t.name]))
export const catalogue = Object.fromEntries(
  Object.entries(registry).map(([k, { schema, ...meta }]) => [k, meta]),
)
const str = z.string().max(8000),
  label = z.string().trim().min(1).max(240),
  points = z.number().positive().max(10000).multipleOf(0.01)
const names = z.array(label).max(30).default([])
export const profiles = ['Python 3.12', 'C++20', 'C17', 'Java 21', 'JavaScript'] as const
const sample = z.strictObject({
  input: str,
  output: str.nullable(),
  open: z.boolean(),
  weight: z.number().min(0).max(1000),
  pin: z.boolean().default(false),
  source: z.enum(['manual', 'table', 'generator']).default('manual'),
  stale: z.boolean().default(false),
  note: str.default(''),
})
export const settings = z.strictObject({
  seed: z.number().int().min(1).max(2147483647),
  kind: z.enum(['numbers', 'string', 'sequence']),
  min: z.int().min(-1000000).max(1000000),
  max: z.int().min(-1000000).max(1000000),
  length: z.int().min(0).max(100),
  low: z.int().min(0).max(100).default(0),
  count: id.max(100),
  alphabet: z.string().max(100).default('abc'),
  separator: z.enum([' ', ',', '\n']).default(' '),
  nonzero: z.boolean().default(false),
  unique: z.boolean().default(false),
  ordered: z.boolean().default(false),
  edges: z.boolean().default(true),
  algorithm: z.literal(1).default(1),
})
const program = z.strictObject({
  manual: z.boolean().optional(),
  input: str,
  output: str,
  reference: str.default(''),
  languages: z
    .array(z.strictObject({ name: z.enum(profiles), starter: str }))
    .min(1)
    .max(5),
  seconds: id.max(30),
  memory: id.max(512),
  compare: z.enum(['exact', 'tokens']),
  partial: z.boolean(),
  tests: z.array(sample).max(200),
  generator: settings.optional(),
  approved: z.boolean(),
})
const block = z.strictObject({
  tool: z.enum(Object.keys(registry) as [keyof typeof registry]),
  version: z.literal(1).default(1),
  value: z.string().max(1500000),
  caption: str.default(''),
  markers: z
    .array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]))
    .max(40)
    .optional(),
})
export const common = {
  title: label,
  section: z.string().max(150).default(''),
  topics: names,
  subtopics: names,
  tags: names,
  lesson: id.optional(),
  version: z.literal(1).default(1),
}
export const question = z.strictObject({
  ...common,
  mode: z.enum(Object.keys(modes) as [keyof typeof modes]),
  level: id.max(3),
  points,
  minutes: id.max(1440).default(2),
  blocks: z.array(block).max(32).default([]),
  options: z.array(z.string().min(1).max(1500000)).max(50).default([]),
  answers: z.array(str).max(100).default([]),
  criteria: z.array(z.strictObject({ label, points })).max(40).default([]),
  explanation: str.default(''),
  comment: str.default(''),
  unit: str.default(''),
  tolerance: z.number().nonnegative().default(0),
  flags: z.array(z.enum(['case', 'spaces', 'punctuation', 'partial', 'shuffle'])).default([]),
  box: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  program: program.optional(),
  requirements: str.default(''),
})
export type Question = z.infer<typeof question>
export type Sample = z.infer<typeof sample>
export function validate(q: Question, ready: boolean, disabled: string[] = []) {
  const { mode: m, answers: a, options: o, program: p } = q
  for (const b of q.blocks) {
    const tool = registry[b.tool]
    check(!b.markers || b.tool === 'image', 'Номера допустимы только на изображении')
    check(tool.editor !== 'answer', 'Выберите способ ответа отдельно')
    check(
      b.version === tool.version && tool.schema.safeParse(b.value).success,
      'Проверьте блок «' + tool.name + '»',
    )
    if (tool.view === 'formula') check(b.value.length <= 1000, 'Максимум 1000 символов в формуле')
    if (tool.view === 'table')
      check(
        b.value.split('\n').every((r) => r.split('|').length <= 32),
        'До 32 столбцов',
      )
  }
  for (const key of [...q.blocks.map((b) => b.tool), m])
    check(!disabled.includes(key), 'Инструмент отключён · ' + key)
  check(!p || m === 'programming', 'Недопустимый блок программы')
  if (!ready) return
  check(
    q.blocks.every((b) => b.value.trim()),
    'Пустой блок',
  )
  if (m === 'programming') {
    check(
      p && (p.manual || (p.approved && p.tests.some((t) => t.weight > 0))),
      'Утвердите тесты с положительным весом',
    )
    check(new Set(p.languages.map((l) => l.name)).size === p.languages.length, 'Языки повторяются')
    if (p.manual && q.criteria.length)
      check(
        Math.abs(q.criteria.reduce((s, c) => s + c.points, 0) - q.points) < 1e-6,
        'Сумма критериев должна совпадать с баллом',
      )
    if (p.manual && !p.approved) return
    const inputs = new Map<string, string>()
    for (const [i, t] of p.tests.entries()) {
      check(!t.stale && t.output !== null, 'Нужен актуальный ответ · тест ' + (i + 1))
      const k = t.input.replace(/\r\n?/g, '\n')
      check(
        !inputs.has(k),
        (inputs.get(k) === t.output ? 'Повтор' : 'Противоречие') + ' · тест ' + (i + 1),
      )
      inputs.set(k, t.output)
    }
    return
  }
  if (['essay', 'manual', 'file'].includes(m)) {
    check(
      q.criteria.length && Math.abs(q.criteria.reduce((s, c) => s + c.points, 0) - q.points) < 1e-6,
      'Сумма критериев должна совпадать с баллом',
    )
    if (m === 'file') check(q.requirements.trim(), 'Укажите требования к файлу')
    return
  }
  if (m === 'area') {
    const b = q.box
    check(
      q.blocks.some((b) => b.tool === 'image') &&
        b &&
        b.every((x) => x >= 0 && x <= 1) &&
        b[0] < b[2] &&
        b[1] < b[3],
      'Отметьте область на изображении',
    )
    return
  }
  check(a.length && a.every((v) => v.trim()), 'Нет правильного ответа')
  if (['single', 'multiple', 'select', 'picture', 'order', 'match', 'groups', 'parts'].includes(m))
    check(o.length >= 2 && new Set(o).size === o.length, 'Нужны разные варианты или элементы')
  if (['single', 'multiple', 'select', 'picture', 'order'].includes(m)) {
    check(
      a.every((v) => /^[1-9]\d*$/.test(v) && Number(v) <= o.length) && new Set(a).size === a.length,
      'Укажите номера правильных вариантов',
    )
    check(m === 'multiple' || a.length === (m === 'order' ? o.length : 1), 'Проверьте число ответов')
  }
  if (['match', 'groups', 'parts'].includes(m))
    check(a.length === o.length, 'Укажите ответ к каждому элементу')
  if (m === 'boolean')
    check(a.length === 1 && ['Верно', 'Неверно'].includes(a[0]), 'Ответ «Верно» или «Неверно»')
  if (m === 'number' || m === 'range')
    check(a.length === 1 && Number.isFinite(Number(a[0].replace(',', '.'))), 'Нужно число')
  if (m === 'trace' || m === 'media')
    check(
      q.blocks.some((b) => b.tool === (m === 'trace' ? 'code' : 'media')),
      'Добавьте код или медиаблок',
    )
}
export function learner(q: Question) {
  const { title, blocks, mode, options, points, unit, requirements, program: p } = q
  return {
    title,
    blocks: blocks.map((b) => ({ ...b, tool: registry[b.tool].view })),
    mode,
    options,
    points,
    unit,
    requirements,
    program: p && {
      input: p.input,
      output: p.output,
      languages: p.languages,
      seconds: p.seconds,
      memory: p.memory,
      tests: (p.approved ? p.tests : [])
        .filter((t) => t.open)
        .map(({ input, output }) => ({ input, output })),
    },
  }
}
