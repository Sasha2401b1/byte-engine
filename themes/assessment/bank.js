'use strict'
const base = '/cabinet/bank',
  root = document.querySelector('#body'),
  msg = document.querySelector('#status')
const statusText = (s) => (msg.textContent = s)
const states = { draft: 'Черновик', ready: 'Готово', archive: 'Архив', trash: 'Корзина' }
const levels = { 1: 'Базовый', 2: 'Средний', 3: 'Повышенный' }
const titles = { question: 'Банк вопросов', work: 'Контрольные работы', tools: 'Предметные инструменты' }
let ctx,
  kind,
  filter = {},
  dirty = false,
  delay,
  busy = false,
  editing,
  load,
  previous
function el(tag, text, cls) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (cls) node.className = cls
  return node
}
function group(cls, ...nodes) {
  const n = el('div', null, cls)
  n.append(...nodes)
  return n
}
const grid = (...nodes) => group('grid', ...nodes),
  bar = (...nodes) => group('actions', ...nodes)
function details(title, ...nodes) {
  const n = el('details')
  n.append(el('summary', title), ...nodes)
  return n
}
function fail(e) {
  statusText(e.message || 'Ошибка. Повторите действие')
  msg.scrollIntoView({ block: 'nearest' })
}
function button(text, run, primary = false) {
  const b = el('button', text, primary ? 'primary' : '')
  b.onclick = async () => {
    b.disabled = true
    try {
      await run()
    } catch (e) {
      fail(e)
    } finally {
      b.disabled = false
    }
  }
  return b
}
function link(text, url) {
  const a = el('a', text)
  a.href = url
  a.target = '_blank'
  a.rel = 'noopener'
  return a
}
function field(name, obj, key, type = 'text', after = () => {}) {
  const label = el('label', name),
    select = typeof type === 'object',
    input = el(select ? 'select' : type === 'area' ? 'textarea' : 'input')
  input.name = key
  if (select) for (const [v, t] of Object.entries(type)) input.add(new Option(t, v))
  else if (type !== 'area') input.type = type
  if (type === 'checkbox') {
    input.checked = !!obj[key]
    label.prepend(input)
  } else {
    input.value = obj[key] ?? (select && !Object.hasOwn(type, '') ? Object.keys(type)[0] : '')
    label.append(input)
  }
  input.oninput = () => {
    obj[key] =
      type === 'checkbox' ? input.checked : type === 'number' ? Number(input.value) : input.value
    after(obj[key])
  }
  return label
}
function lines(label, obj, key, sep = '\n') {
  return field(
    label,
    { value: (obj[key] || []).join(sep) },
    'value',
    sep === '\n' ? 'area' : 'text',
    (v) => (obj[key] = v ? v.split(sep).filter(Boolean) : []),
  )
}
function file(accept, run) {
  const input = el('input')
  input.type = 'file'
  input.accept = accept
  input.onchange = async () => {
    const f = input.files[0]
    if (!f) return
    try {
      if (f.size > 8000000) throw Error('Размер больше 8 МБ')
      await run(f)
    } catch (e) {
      fail(e)
    }
  }
  return input
}
function dataURL(f) {
  return new Promise((ok, no) => {
    const reader = new FileReader()
    reader.onload = () => ok(reader.result)
    reader.onerror = no
    reader.readAsDataURL(f)
  })
}
async function request(data, path = '', name) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': document.querySelector('[name=csrf]').content,
    },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw Error((await res.json()).error)
  if (!name) return res.json()
  const a = el('a')
  a.href = URL.createObjectURL(await res.blob())
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
const api = (op, data = {}) => request({ ...data, op })
const choices = () =>
  Object.fromEntries(
    ctx.loads.map((l) => [l.id, [l.name, l.label, l.subgroup, l.school].filter(Boolean).join(' · ')]),
  )
function init() {
  clearTimeout(delay)
  editing = null
  dirty = false
  root.replaceChildren()
  statusText('')
  window.scrollTo(0, 0)
}
function arrange(arr, i, draw) {
  const move = (j) => {
    if (j >= 0 && j < arr.length) {
      ;[arr[i], arr[j]] = [arr[j], arr[i]]
      draw()
    }
  }
  return bar(
    button('↑', () => move(i - 1)),
    button('↓', () => move(i + 1)),
    button('Убрать', () => {
      arr.splice(i, 1)
      draw()
    }),
  )
}
function tools() {
  root.append(el('h1', titles.tools))
  for (const [tool, title] of Object.entries(ctx.tools)) {
    const data = ctx.config.find((c) => c.tool === tool) || { enabled: true, recommended: [] }
    const node = el('section')
    node.append(
      el('h2', title),
      el('p', ctx.catalogue[tool].description),
      el(
        'small',
        tool +
          ' · версия ' +
          ctx.catalogue[tool].version +
          (ctx.catalogue[tool].compatible ? ' · совместимо с 0.6.0' : ' · несовместимо'),
      ),
      field('Включён', data, 'enabled', 'checkbox'),
    )
    const pick = grid()
    for (const s of ctx.subjects)
      pick.append(
        field(
          s.name,
          { yes: data.recommended.includes(s.id) },
          'yes',
          'checkbox',
          (v) =>
            (data.recommended = v
              ? [...data.recommended, s.id]
              : data.recommended.filter((x) => x !== s.id)),
        ),
      )
    node.append(
      details('Рекомендовать для предметов', pick),
      button(
        'Применить',
        async () => {
          await api('configure', { ...data, tool })
          ctx = await api('context')
          statusText('Настройки сохранены')
        },
        true,
      ),
    )
    root.append(node)
  }
}
async function home() {
  init()
  previous = null
  kind =
    location.hash === '#work' ? 'work' : location.hash === '#tools' && ctx.admin ? 'tools' : 'question'
  if (kind === 'tools') return tools()
  const q = kind === 'question'
  const loadChoice = field('Нагрузка для создания', { load }, 'load', choices(), (v) => {
    load = +v
    filter.load = v
    const picker = root.querySelector('details [name=load]')
    if (picker) picker.value = v
  })
  root.append(el('h1', titles[kind]))
  if (!load) root.append(el('p', 'Нужна активная нагрузка. Обратитесь к владельцу.'))
  else
    root.append(
      grid(
        loadChoice,
        button(q ? '+ Создать вопрос' : '+ Создать работу', () => edit(fresh(kind)), true),
      ),
    )
  const controls = details('Поиск и фильтры')
  controls.open = innerWidth > 600
  controls.append(
    grid(
      field('Поиск по названию, теме, тегам', filter, 'query'),
      field('Предмет', filter, 'subject', {
        '': 'Все предметы',
        ...Object.fromEntries(ctx.loads.map((l) => [l.subject, l.name])),
      }),
      field('Класс и предмет', filter, 'load', { '': 'Все нагрузки', ...choices() }),
      field('Состояние', filter, 'state', { '': 'Активные', ...states }),
      field('Доступ', filter, 'scope', { mine: 'Мои', others: 'Доступные мне', all: 'Все' }),
      field('Порядок', filter, 'order', {
        updated: 'Новые сверху',
        title: 'По названию',
        level: 'По сложности',
      }),
    ),
  )
  if (q)
    controls.append(
      grid(
        field('Тип', filter, 'mode', { '': 'Все типы', ...ctx.modes }),
        field('Сложность', filter, 'level', { 0: 'Все уровни', ...levels }),
      ),
    )
  const list = el('div'),
    selection = new Map()
  async function show(page = 1) {
    const rows = await api('list', { kind, ...filter, page })
    list.replaceChildren()
    selection.clear()
    for (const r of rows) {
      const card = el('article')
      card.append(
        group(
          'row',
          el(
            'small',
            '#' +
              r.id +
              ' · ' +
              (ctx.modes[r.mode] || r.mode) +
              ' · ' +
              r.points +
              ' б. · ред. ' +
              r.rev,
          ),
          el('span', states[r.state], 'pill'),
        ),
        el('h3', r.title),
        el(
          'small',
          [choices()[r.load] || r.subject, r.section, ...r.topics].filter(Boolean).join(' / '),
        ),
        bar(
          button('Открыть', async () => edit(await api('get', { id: r.id }))),
          link('Просмотр', base + '/preview?id=' + r.id),
          button('Копия', async () => {
            await api('copy', { id: r.id, load })
            await show()
          }),
          field('Выбрать', { yes: false }, 'yes', 'checkbox', (yes) =>
            yes ? selection.set(r.id, { id: r.id, rev: r.rev }) : selection.delete(r.id),
          ),
        ),
      )
      if (r.batch)
        card.append(
          button('Отменить импорт всей партии', async () => {
            if (confirm('Переместить всю партию в корзину?')) {
              await api('undo', { batch: r.batch })
              await show()
            }
          }),
        )
      list.append(card)
    }
    if (!rows.length)
      list.append(el('p', 'Подходящих записей нет. Измените фильтры или создайте первую карточку.'))
    const nav = bar(el('small', 'Страница ' + page))
    if (page > 1) nav.append(button('Назад', () => show(page - 1)))
    if (rows.length === 25) nav.append(button('Далее', () => show(page + 1)))
    list.append(nav)
  }
  controls.append(button('Найти', () => show(), true))
  const bulk = { state: 'archive', format: q ? 'json' : 'zip', load: '', section: '' }
  root.append(
    controls,
    details(
      'Действия с выбранными',
      grid(
        field('Новый статус', bulk, 'state', states),
        field('Перенести при сохранении', bulk, 'load', { '': 'Оставить на месте', ...choices() }),
        field('Новый раздел', bulk, 'section'),
      ),
      button('Применить к выбранным', async () => {
        await api('bulk', { ...bulk, items: [...selection.values()] })
        await show()
      }),
      grid(
        field(
          'Формат',
          bulk,
          'format',
          q ? { json: 'JSON', zip: 'ZIP', csv: 'CSV', xlsx: 'XLSX' } : { zip: 'ZIP' },
        ),
        button('Выгрузить с ключами', () => {
          if (!selection.size) throw Error('Выберите записи')
          return request(
            { ids: [...selection.keys()], format: bulk.format },
            '/export',
            'bank.' + bulk.format,
          )
        }),
      ),
    ),
  )
  if (q && load) root.append(importer(show))
  root.append(list)
  await show()
}
function importer(show) {
  const out = el('div'),
    d = { map: [] }
  const preview = async () => {
    if (!d.file) throw Error('Сначала выберите файл')
    const r = await api('import', { ...d, load })
    out.replaceChildren()
    if (r.columns.length) {
      const opts = Object.fromEntries(r.columns.map((s, i) => [i, s]))
      opts[-1] = 'Пропустить'
      if (!d.map.length) d.map = Array.from({ length: 8 }, (_, i) => (i < r.columns.length ? i : -1))
      out.append(
        grid(
          ...['Вопрос', 'Тип', 'Варианты', 'Ответы', 'Баллы', 'Уровень', 'Темы', 'Карточка JSON'].map(
            (s, i) => field(s, d.map, i, opts, (v) => (d.map[i] = +v)),
          ),
        ),
      )
    }
    out.append(el('pre', [...r.errors, ...r.titles].join('\n')))
    if (!r.errors.length)
      out.append(
        button(
          'Подтвердить импорт · ' + r.titles.length,
          async () => {
            await api('import', { ...d, load, confirm: r.hash })
            out.replaceChildren()
            await show()
            statusText('Импорт завершён')
          },
          true,
        ),
      )
  }
  return details(
    'Импорт и шаблоны',
    bar(
      ...['csv', 'xlsx', 'json'].map((format) =>
        button('Шаблон ' + format.toUpperCase(), () =>
          request({ ids: [], format }, '/export', 'example.' + format),
        ),
      ),
    ),
    el(
      'p',
      'CSV, XLSX, DOCX с одной таблицей, JSON или ZIP. Для ручного заполнения очистите столбец «Карточка JSON». Разделитель элементов — |.',
    ),
    file('.csv,.xlsx,.json,.zip,.docx', async (f) => {
      d.file = (await dataURL(f)).split(',')[1]
      d.format = f.name.split('.').pop().toLowerCase()
      d.map = []
      await preview()
    }),
    button('Проверить сопоставление', preview),
    out,
  )
}
function fresh(k) {
  const common = { title: '', section: '', topics: [], tags: [] }
  return {
    kind: k,
    load,
    mine: true,
    state: 'draft',
    data:
      k === 'question'
        ? {
            ...common,
            mode: 'single',
            level: 1,
            minutes: 2,
            points: 1,
            blocks: [],
            options: [],
            answers: [],
            criteria: [],
            flags: [],
          }
        : {
            ...common,
            mode: 'Контрольная работа',
            minutes: 45,
            attempts: 1,
            pass: 50,
            variants: [[]],
            scale: [
              { from: 0, grade: '2' },
              { from: 50, grade: '3' },
              { from: 70, grade: '4' },
              { from: 90, grade: '5' },
            ],
          },
  }
}
const localKey = () => 'bank-draft-' + ctx.account
function changed() {
  if (!editing || (!editing.mine && !editing.can_edit)) return
  dirty = true
  clearTimeout(delay)
  try {
    sessionStorage.setItem(localKey(), JSON.stringify(editing))
  } catch {
    statusText('Нет места в браузере. Сохраните на сервере')
  }
  if (editing.state === 'draft' && editing.data.title.trim())
    delay = setTimeout(() => persist('draft').catch(fail), 1800)
}
async function persist(state) {
  const b = editing
  if (busy) throw Error('Дождитесь сохранения')
  busy = true
  clearTimeout(delay)
  try {
    const snapshot = JSON.stringify(b.data)
    const r = await api('save', {
      id: b.id,
      rev: b.rev,
      kind: b.kind,
      load: b.load,
      state,
      data: b.data,
    })
    Object.assign(b, r, { state })
    if (editing !== b) return
    if (snapshot !== JSON.stringify(b.data)) {
      changed()
      return
    }
    dirty = false
    sessionStorage.removeItem(localKey())
    statusText('Сохранено · ' + states[state] + ' · редакция ' + b.rev)
    document.querySelector('#links').replaceChildren(outputs(b))
  } finally {
    busy = false
  }
}
function outputs(b) {
  const n = el('div')
  if (!b.id) return n
  const options = { variant: 1, view: 'student' }
  const links = bar()
  function update() {
    const query = '?' + new URLSearchParams({ id: b.id, rev: b.rev, ...options })
    links.replaceChildren(
      link('Просмотр', base + '/preview' + query),
      link('Смартфон', base + '/preview' + query + '&phone=1'),
      link('Скачать PDF', base + '/pdf' + query),
    )
  }
  n.append(
    grid(
      field(
        'Вариант',
        options,
        'variant',
        Object.fromEntries((b.data.variants || [[]]).map((_, i) => [i + 1, i + 1])),
        update,
      ),
      field(
        'Печать сохранённой редакции',
        options,
        'view',
        {
          student: 'Для ученика',
          sheet: 'Лист ответов',
          key: 'Правильные ответы',
          criteria: 'Критерии',
        },
        update,
      ),
    ),
    links,
  )
  update()
  return n
}
async function edit(b) {
  init()
  editing = b
  const q = b.kind === 'question',
    data = b.data,
    body = el('div'),
    links = el('div'),
    lesson = el('div')
  links.id = 'links'
  links.append(outputs(b))
  const redraw = () => {
    body.replaceChildren()
    if (q) questionEditor(body, data, redraw)
    else workEditor(body, data, redraw)
    changed()
  }
  const lessons = async () => {
    lesson.replaceChildren()
    if (!choices()[b.load]) return
    const items = await api('lessons', { load: b.load })
    lesson.append(
      field(
        'Урок КТП',
        data,
        'lesson',
        {
          '': 'Без привязки',
          ...Object.fromEntries(items.map((r) => [r.number, r.number + ' · ' + r.title])),
        },
        (v) => (data.lesson = +v || undefined),
      ),
    )
  }
  const back = button('← Назад', () => {
    if (busy || (dirty && !confirm('Выйти из редактора?'))) return
    if (previous) {
      const w = previous
      previous = null
      return edit(w)
    }
    return home()
  })
  const actions = bar(back)
  if (b.mine || b.can_edit)
    actions.append(
      button('В черновики', () => persist('draft')),
      button('Готово', () => persist('ready'), true),
    )
  root.append(actions, el('h1', q ? 'Карточка вопроса' : 'Конструктор работы'), links)
  const form = el('section')
  form.append(
    grid(
      field('Предмет и класс', b, 'load', choices(), (v) => {
        b.load = +v
        delete data.lesson
        lessons().catch(fail)
        redraw()
      }),
      lesson,
    ),
    field(q ? 'Формулировка' : 'Название', data, 'title', 'area'),
    grid(
      field(q ? 'Раздел' : 'Папка', data, 'section'),
      lines('Темы через запятую', data, 'topics', ','),
      lines('Подтемы через запятую', data, 'subtopics', ','),
      lines('Теги через запятую', data, 'tags', ','),
    ),
    body,
  )
  if (q) questionEditor(body, data, redraw)
  else workEditor(body, data, redraw)
  form.addEventListener('input', changed)
  root.append(form)
  if (b.id && b.mine) {
    const share = { login: '', shared: b.shared, copy: b.can_copy, edit: b.can_edit }
    root.append(
      details(
        'Доступ · сейчас ' +
          (b.shared ? 'общий' : b.audience ? 'преподаватель №' + b.audience : 'личный'),
        el(
          'p',
          'Доступ включает ключи и материалы текущей редакции. Очистите логин и отключите общий доступ, чтобы закрыть запись.',
        ),
        field('Логин преподавателя', share, 'login'),
        grid(
          field('Все преподаватели', share, 'shared', 'checkbox'),
          field('Копирование и экспорт', share, 'copy', 'checkbox'),
          field('Редактирование', share, 'edit', 'checkbox'),
        ),
        button('Сохранить доступ', async () => {
          await api('share', { id: b.id, ...share })
          statusText('Доступ изменён')
        }),
      ),
    )
  }
  if (b.mine && b.id)
    root.append(
      button('История изменений', async () => {
        const fresh = await api('get', { id: b.id })
        const history = el('section')
        history.append(el('h2', 'Версии · автор №' + fresh.author))
        for (const h of fresh.history)
          history.append(
            bar(
              el(
                'small',
                '#' + h.rev + ' · ' + new Date(h.stamp).toLocaleString('ru') + ' · ' + states[h.state],
              ),
              link('Просмотр', base + '/preview?id=' + b.id + '&rev=' + h.rev),
              button('Вернуть в черновик', async () => {
                const old = await api('get', { id: b.id, rev: h.rev })
                await api('save', { ...old, rev: b.rev, state: 'draft' })
                await edit(await api('get', { id: b.id }))
              }),
            ),
          )
        root.append(history)
        history.scrollIntoView()
      }),
    )
  if (!b.mine && !b.can_edit)
    form.querySelectorAll('input,textarea,button,select').forEach((x) => (x.disabled = true))
  await lessons()
}
function questionEditor(node, q, draw) {
  const sub = ctx.loads.find((l) => l.id === editing.load)?.subject
  const enabled = (k) => !ctx.config.some((t) => t.tool === k && !t.enabled)
  const recommended = (k) => ctx.config.some((t) => t.tool === k && t.recommended.includes(sub))
  const mode = Object.fromEntries(Object.entries(ctx.modes).filter(([k]) => enabled(k) || k === q.mode))
  node.append(
    grid(
      field('Способ ответа', q, 'mode', mode, () => {
        if (q.mode !== 'programming') delete q.program
        if (q.mode !== 'area') delete q.box
        draw()
      }),
      field('Сложность', q, 'level', levels, (v) => (q.level = +v)),
      field('Баллы', q, 'points', 'number'),
      field('Минуты', q, 'minutes', 'number'),
    ),
  )
  const add = bar()
  for (const [k, v] of Object.entries(ctx.tools).sort(([a], [b]) => +recommended(b) - +recommended(a))) {
    if (!enabled(k) || ctx.catalogue[k].editor === 'answer') continue
    add.append(
      button((recommended(k) ? '★ ' : '+ ') + v, () => {
        q.blocks.push({
          tool: k,
          value:
            {
              logic: 'A ∧ (B ∨ ¬C)',
              radix: '101_{2}',
              formula: '\\frac{a}{b}',
              table: 'A|B|A ∧ B\n0|0|0',
            }[k] || '',
          caption: '',
        })
        draw()
      }),
    )
  }
  node.append(el('h2', 'Материалы вопроса'), add)
  q.blocks.forEach((b, i) => {
    const block = el('article')
    block.append(group('row', el('b', ctx.tools[b.tool]), arrange(q.blocks, i, draw)))
    if (b.tool === 'image') {
      block.append(
        file('image/png,image/jpeg,image/webp', async (f) => {
          b.value = await dataURL(f)
          delete b.markers
          delete q.box
          draw()
        }),
      )
      if (b.value) {
        const img = el('img'),
          rect = el('span'),
          box = group('map', img, rect)
        img.src = b.value
        block.append(box)
        let markMode = false
        const updateMarkers = () => {
          box.querySelectorAll('b').forEach((n) => n.remove())
          ;(b.markers || []).forEach(([x, y], j) => {
            const n = el('b', String(j + 1), 'pin')
            n.style.left = x * 100 + '%'
            n.style.top = y * 100 + '%'
            box.append(n)
          })
        }
        updateMarkers()
        const toggle = button('Поставить номер', () => {
          markMode = !markMode
          toggle.textContent = markMode ? 'Закончить нумерацию' : 'Поставить номер'
        })
        block.append(
          bar(
            toggle,
            button('Убрать последний номер', () => {
              b.markers?.pop()
              updateMarkers()
              changed()
            }),
          ),
        )
        img.addEventListener('click', (e) => {
          if (!markMode) return
          e.stopImmediatePropagation()
          const r = img.getBoundingClientRect()
          ;(b.markers ??= []).push([(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height])
          updateMarkers()
          changed()
        })
        if (q.mode === 'area' && q.blocks.find((x) => x.tool === 'image') === b) {
          block.append(el('small', 'Коснитесь двух противоположных углов правильной области.'))
          let first
          function mark() {
            const [x, y, a, b] = q.box || [0, 0, 0, 0]
            Object.assign(rect.style, {
              left: x * 100 + '%',
              top: y * 100 + '%',
              width: (a - x) * 100 + '%',
              height: (b - y) * 100 + '%',
            })
          }
          mark()
          img.onclick = (e) => {
            const r = img.getBoundingClientRect(),
              x = (e.clientX - r.left) / r.width,
              y = (e.clientY - r.top) / r.height
            if (!first) {
              first = [x, y]
              statusText('Выберите второй угол')
              return
            }
            q.box = [
              Math.min(first[0], x),
              Math.min(first[1], y),
              Math.max(first[0], x),
              Math.max(first[1], y),
            ]
            first = null
            mark()
            changed()
            statusText('Область отмечена')
          }
        }
      }
    } else
      block.append(
        field(
          {
            table: 'Ячейки через |, строки с новой строки',
            formula: 'Формула LaTeX',
            media: 'Локальный путь к записи',
            link: 'Путь к материалу',
          }[b.tool] || 'Содержимое',
          b,
          'value',
          'area',
        ),
      )
    block.append(field(b.tool === 'code' ? 'Язык' : 'Подпись', b, 'caption'))
    node.append(block)
  })
  node.append(el('h2', 'Ответ и оценивание'))
  if (q.mode === 'programming') programEditor(node, q, draw)
  if (['file', 'manual', 'essay', 'programming'].includes(q.mode)) {
    node.append(field('Требования к работе или файлам', q, 'requirements', 'area'))
    q.criteria.forEach((c, i) =>
      node.append(
        grid(
          field('Критерий', c, 'label'),
          field('Баллы', c, 'points', 'number'),
          arrange(q.criteria, i, draw),
        ),
      ),
    )
    node.append(
      button('+ Критерий', () => {
        q.criteria.push({ label: '', points: 1 })
        draw()
      }),
    )
  } else if (q.mode !== 'area') {
    const choice = ['single', 'multiple', 'order', 'picture', 'select'].includes(q.mode)
    if (q.mode === 'picture') {
      q.options.forEach((v, i) => {
        const img = el('img')
        img.src = v
        img.width = 140
        node.append(bar(el('b', String(i + 1)), img, arrange(q.options, i, draw)))
      })
      node.append(
        file('image/png,image/jpeg,image/webp', async (f) => {
          q.options.push(await dataURL(f))
          draw()
        }),
      )
    } else if (choice || ['parts', 'groups', 'match', 'table', 'gaps'].includes(q.mode))
      node.append(lines('Варианты или элементы, каждый с новой строки', q, 'options'))
    node.append(
      lines(
        choice
          ? 'Номера верных вариантов по одному в строке, начиная с 1'
          : q.mode === 'boolean'
            ? 'Верно или Неверно'
            : 'Ответы по одному в строке',
        q,
        'answers',
      ),
    )
    if (['number', 'range'].includes(q.mode))
      node.append(grid(field('Единицы', q, 'unit'), field('Погрешность', q, 'tolerance', 'number')))
    const flags = grid()
    for (const [key, name] of Object.entries({
      case: 'Учитывать регистр',
      spaces: 'Игнорировать пробелы',
      punctuation: 'Игнорировать пунктуацию',
      partial: 'Частичный балл',
      shuffle: 'Перемешивать выбор',
    }))
      flags.append(
        field(
          name,
          { on: q.flags.includes(key) },
          'on',
          'checkbox',
          (on) => (q.flags = on ? [...q.flags, key] : q.flags.filter((f) => f !== key)),
        ),
      )
    node.append(flags)
  }
  node.append(
    grid(
      field('Пояснение к ключу', q, 'explanation', 'area'),
      field('Личный комментарий', q, 'comment', 'area'),
    ),
  )
}
function workEditor(node, w, draw) {
  node.append(
    grid(
      field('Вид работы', w, 'mode'),
      field('Минуты', w, 'minutes', 'number'),
      field('Попытки', w, 'attempts', 'number'),
      field('Шаблон', w, 'template', 'checkbox'),
    ),
    grid(
      field('Описание', w, 'description', 'area'),
      field('Инструкция ученику', w, 'instruction', 'area'),
    ),
  )
  const rule = {
    count: w.variants.length,
    basic: 10,
    middle: 7,
    high: 3,
    seed: w.seed || 1,
    repeat: false,
    mix: true,
    answers: true,
    topic: '',
    section: '',
    mode: '',
    fixed: '',
  }
  node.append(
    details(
      'Автоматическая сборка',
      el(
        'p',
        'По одному баллу за вопрос. Сборка заменяет текущий состав. Закреплённые вопросы входят в квоты.',
      ),
      grid(
        ...Object.entries({
          count: 'Вариантов',
          basic: 'Базовых',
          middle: 'Средних',
          high: 'Повышенных',
          seed: 'Начальное число',
        }).map(([k, t]) => field(t, rule, k, 'number')),
        field('Тема', rule, 'topic'),
        field('Раздел', rule, 'section'),
        field('Тип', rule, 'mode', { '': 'Любой', ...ctx.modes }),
        field('Закрепить номера через запятую', rule, 'fixed'),
      ),
      grid(
        field('Разрешить пересечения', rule, 'repeat', 'checkbox'),
        field('Смешать вопросы', rule, 'mix', 'checkbox'),
        field('Перемешать разрешённые ответы', rule, 'answers', 'checkbox'),
      ),
      button(
        'Собрать варианты',
        async () => {
          const v = await api('assemble', {
            ...rule,
            load: editing.load,
            quota: [rule.basic, rule.middle, rule.high],
            fixed: rule.fixed ? rule.fixed.split(',').map(Number) : [],
          })
          w.variants = v
          w.seed = rule.seed
          draw()
        },
        true,
      ),
    ),
  )
  const list = el('div'),
    selection = { variant: 0, query: '' }
  let replacement = null
  const render = () => {
    list.replaceChildren()
    const v = w.variants[selection.variant]
    list.append(
      el(
        'h2',
        'Вопросов · ' + v.length + ' / Баллы · ' + v.reduce((n, r) => n + r.points, 0).toFixed(2),
      ),
    )
    v.forEach((r, i) =>
      list.append(
        grid(
          group(
            'actions',
            el('b', i + 1 + '. ' + (r.title || '№' + r.id) + ' · ред. ' + r.rev),
            button('Заменить', async () => {
              replacement = r
              found.closest('details').open = true
              await find()
              found.scrollIntoView()
            }),
          ),
          field('Раздел', r, 'section'),
          field('Баллы', r, 'points', 'number'),
          arrange(v, i, () => {
            render()
            changed()
          }),
        ),
      ),
    )
  }
  const found = el('div')
  async function find(page = 1) {
    const l = ctx.loads.find((x) => x.id === editing.load)
    if (!l) return
    const rows = await api('list', {
      kind: 'question',
      subject: l.subject,
      state: 'ready',
      query: selection.query,
      page,
    })
    found.replaceChildren()
    if (replacement)
      found.append(
        button('Отменить замену', () => {
          replacement = null
          return find(page)
        }),
      )
    for (const r of rows)
      found.append(
        bar(
          el('span', '#' + r.id + ' · ' + r.title),
          button(replacement ? 'Выбрать замену' : 'Добавить', () => {
            const v = w.variants[selection.variant]
            if (v.some((x) => x.id === r.id)) throw Error('Этот вопрос уже есть')
            const entry = { id: r.id, title: r.title, rev: r.rev, points: +r.points, section: r.section }
            if (replacement) {
              if (!v.includes(replacement)) throw Error('Выберите вопрос для замены заново')
              Object.assign(replacement, entry)
              replacement = null
              found.replaceChildren()
            } else v.push(entry)
            render()
            changed()
          }),
        ),
      )
    if (!rows.length) found.append(el('small', 'Нет готовых вопросов по предмету'))
    if (page > 1) found.append(button('Назад', () => find(page - 1)))
    if (rows.length === 25) found.append(button('Далее', () => find(page + 1)))
  }
  node.append(
    grid(
      field(
        'Редактируемый вариант',
        selection,
        'variant',
        Object.fromEntries(w.variants.map((_, i) => [i, 'Вариант ' + (i + 1)])),
        render,
      ),
      button('+ Вариант', () => {
        w.variants.push([])
        draw()
      }),
    ),
    list,
    details(
      'Добавить из банка',
      field('Поиск', selection, 'query'),
      bar(
        button('Показать вопросы', () => find()),
        button('Создать новый вопрос', async () => {
          if (!w.title) throw Error('Сначала введите название')
          await persist('draft')
          previous = editing
          load = editing.load
          await edit(fresh('question'))
        }),
      ),
      found,
    ),
  )
  render()
  const scale = el('section'),
    info = { points: 0 },
    out = el('p')
  scale.append(
    el('h2', 'Шкала и проходной балл'),
    field('Зачёт от, %', w, 'pass', 'number'),
    button('Зачёт / незачёт', () => {
      w.scale = [
        { from: 0, grade: 'Незачёт' },
        { from: w.pass, grade: 'Зачёт' },
      ]
      draw()
    }),
  )
  w.scale.forEach((s, i) =>
    scale.append(
      grid(field('От, %', s, 'from', 'number'), field('Оценка', s, 'grade'), arrange(w.scale, i, draw)),
    ),
  )
  scale.append(
    button('+ Порог', () => {
      w.scale.push({ from: 100, grade: '' })
      draw()
    }),
    grid(
      field('Пробный балл', info, 'points', 'number'),
      button('Рассчитать', async () => {
        const r = await api('grade', { data: w, points: info.points })
        out.textContent = r.percent.toFixed(2) + ' % · ' + r.grade
      }),
    ),
    out,
  )
  node.append(scale)
}
async function start() {
  ctx = await api('context')
  load = ctx.loads[0]?.id
  document.querySelector('#tools').hidden = !ctx.admin
  window.onhashchange = () => {
    if (
      busy ||
      (dirty && !confirm('Перейти в другой раздел? Местная копия останется в этой вкладке.'))
    ) {
      history.replaceState(null, '', '#' + kind)
      return
    }
    filter = {}
    home().catch(fail)
  }
  window.onbeforeunload = (e) => {
    if (dirty) {
      e.preventDefault()
      e.returnValue = ''
    }
  }
  window.ononline = () => {
    if (dirty && editing.state === 'draft') changed()
  }
  await home()
  const last = sessionStorage.getItem(localKey())
  if (last)
    root.prepend(
      bar(
        button('Восстановить местный черновик', () => edit(JSON.parse(last))),
        button('Убрать черновик', () => {
          sessionStorage.removeItem(localKey())
          return home()
        }),
      ),
    )
}
start().catch(fail)
