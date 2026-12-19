'use strict'
const view = document.querySelector('#view'),
  notice = document.querySelector('#notice'),
  base = '/cabinet/tests'
let ctx,
  timer,
  dirty = false
function el(tag, ...children) {
  const e = document.createElement(tag)
  e.append(...children.filter((x) => x != null))
  return e
}
function box(cls, ...children) {
  const e = el('div', ...children)
  e.className = cls
  return e
}
const line = (...x) => box('line', ...x),
  grid = (...x) => box('grid', ...x),
  panel = (...x) => el('article', ...x),
  fold = (name, ...x) => el('details', el('summary', name), ...x)
function error(e) {
  notice.textContent = e.message || String(e)
}
notice.onclick = () => (notice.textContent = '')
function button(title, fn, cls = '') {
  const e = el('button', title)
  e.type = 'button'
  e.className = cls
  e.onclick = async () => {
    notice.textContent = ''
    e.disabled = true
    try {
      await fn()
    } catch (err) {
      error(err)
    } finally {
      e.disabled = false
    }
  }
  return e
}
function link(title, url) {
  const e = el('a', title)
  e.href = url
  return e
}
function field(name, type = 'text', value = '') {
  const input = el(type === 'area' ? 'textarea' : 'input')
  if (type !== 'area') input.type = type
  if (type === 'checkbox') input.checked = !!value
  else input.value = value
  const label = type === 'checkbox' ? el('label', input, name) : el('label', name, input)
  return Object.assign(input, { label })
}
function select(name, options, value) {
  const e = el('select')
  for (const option of options) {
    const [k, v] = Array.isArray(option) ? option : [option, option]
    e.add(new Option(v, k))
  }
  if (value !== undefined) e.value = value
  return Object.assign(e, { label: el('label', name, e) })
}
const fmt = (v, zone) =>
  new Date(v).toLocaleString('ru', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' })
async function api(op, data = {}, download) {
  const r = await fetch(base + (op === 'export' ? '/export' : ''), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': document.querySelector('[name=csrf]').content,
    },
    body: JSON.stringify({ op, ...data }),
  })
  if (!r.ok) {
    const e = new Error((await r.json()).error || 'Ошибка запроса')
    e.status = r.status
    throw e
  }
  if (download) {
    const a = link('', URL.createObjectURL(await r.blob()))
    a.download = download
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10000)
    return
  }
  return r.json()
}
function fileText(file) {
  if (!file || file.size > 2097152) throw Error('Выберите файл до 2 МиБ')
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}
function show(...nodes) {
  clearInterval(timer)
  view.replaceChildren(...nodes.filter((x) => x != null))
  scrollTo(0, 0)
}
async function home() {
  ctx = await api('list')
  show(el('h1', ctx.works ? 'Мои контрольные работы' : 'Контрольные и тесты'))
  if (ctx.works) teacher()
  for (const key of Object.keys(localStorage))
    if (
      key.startsWith('byte-test:' + ctx.account + ':') &&
      !ctx.cards.some((c) => key === 'byte-test:' + ctx.account + ':' + c.id + ':' + c.live)
    )
      localStorage.removeItem(key)
  if (!ctx.works && !ctx.cards.length) view.append(panel('Пока нет назначений'))
  const cards = grid()
  for (const s of ctx.cards) {
    const card = panel(
      line(box('tag', s.status), s.mode),
      el('h2', s.title),
      el('p', s.subject + ' · ' + s.label + ' · ' + s.teacher),
      el('p', s.instruction),
      el('p', s.count + ' заданий · ' + s.max + ' б. · ' + s.minutes + ' мин'),
      el('p', fmt(s.opens, s.zone) + ' — ' + fmt(s.closes, s.zone) + ' · ' + s.zone),
      el('p', 'Осталось попыток · ' + s.remaining),
    )
    if (s.ready)
      card.append(
        button(
          s.live ? 'Продолжить' : 'Начать',
          async () => {
            if (!s.live && !confirm('Начать попытку? Сервер запустит таймер.')) return
            await exam(
              s,
              await api(s.live ? 'resume' : 'start', {
                seat: s.id,
                attempt: s.live,
                ordinal: s.ordinal,
              }),
            )
          },
          'main',
        ),
      )
    if (s.result) {
      const r = s.result
      card.append(
        el('h2', 'Результат'),
        line(
          r.grade && 'Оценка ' + r.grade,
          r.points != null ? r.points + ' / ' + s.max + ' б.' : '',
          r.percent != null ? r.percent + ' %' : '',
        ),
      )
      for (const d of r.details)
        if (d.mark || d.answer || d.comment || d.key || d.explanation)
          card.append(
            fold(
              d.title,
              d.mark
                ? d.mark.skipped
                  ? 'Пропущено'
                  : d.mark.points != null
                    ? d.mark.points + ' / ' + d.mark.max
                    : d.mark.correct
                      ? 'Верно'
                      : d.mark.partial
                        ? 'Частично'
                        : 'Неверно'
                : '',
              d.answer ? el('pre', answerText(d.answer)) : '',
              d.key ? el('p', 'Ключ · ' + JSON.stringify(d.key)) : '',
              el('p', d.comment, d.explanation),
            ),
          )
    }
    cards.append(card)
  }
  view.append(cards)
}
function answerText(e) {
  return e
    ? [e.language, Array.isArray(e.value) ? e.value.join('\n') : JSON.stringify(e.value)]
        .filter(Boolean)
        .join('\n')
    : '—'
}
function image(src) {
  const img = el('img')
  img.src = src
  img.alt = 'Изображение задания'
  return img
}
function statement(q, point) {
  const body = el('div')
  for (const b of q.blocks) {
    if (b.tool === 'media') {
      const video = el('video')
      video.controls = true
      video.preload = 'metadata'
      const url = URL.createObjectURL(
        new Blob([Uint8Array.from(atob(b.value), (s) => s.charCodeAt(0))], { type: 'video/mp4' }),
      )
      video.src = url
      video.style.maxWidth = '100%'
      body.append(video)
      const listener = new MutationObserver(() => {
        if (!video.isConnected) {
          URL.revokeObjectURL(url)
          listener.disconnect()
        }
      })
      listener.observe(view, { childList: true, subtree: true })
    } else if (b.tool === 'image') {
      const img = image(b.value),
        f = el('figure', img)
      for (const [i, [x, y]] of (b.markers || []).entries()) pin(f, x, y, i + 1)
      if (point) {
        img.style.cursor = 'crosshair'
        img.onclick = (e) => {
          const r = img.getBoundingClientRect()
          point((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, f)
        }
      }
      body.append(f)
    } else if (b.tool === 'table') {
      const table = el('table')
      for (const r of b.value.split('\n'))
        table.append(el('tr', ...r.split('|').map((v) => el('td', v))))
      body.append(box('scroll', table))
    } else if (b.math) {
      const math = el('div')
      math.innerHTML = b.math
      body.append(math)
    } else
      body.append(
        box('text', el({ code: 'pre', bold: 'strong', heading: 'h3' }[b.tool] || 'p', b.value)),
      )
    body.append(el('small', b.caption))
  }
  body.append(el('p', q.requirements, q.unit ? ' · ' + q.unit : ''))
  return body
}
function pin(f, x, y, label) {
  const node = el('span', label)
  node.style.left = x * 100 + '%'
  node.style.top = y * 100 + '%'
  f.append(node)
  return node
}
function codeEditor(q, e, change) {
  const p = q.program,
    lang = select(
      'Язык',
      p.languages.map((l) => l.name),
      e.language,
    ),
    source = field('Исходник', 'area', e.value[0] ?? p.languages[0].starter),
    preview = el('pre')
  const wrap = box(
    'editor',
    el('strong', 'Программу проверяет преподаватель без запуска'),
    el('p', p.input + ' → ' + p.output),
    ...p.tests.map((t) => el('pre', t.input + ' → ' + t.output)),
    lang.label,
    source.label,
    button('Во весь экран', () =>
      document.fullscreenElement ? document.exitFullscreen() : wrap.requestFullscreen(),
    ),
    preview,
  )
  source.className = 'code'
  source.spellcheck = false
  function highlight() {
    preview.replaceChildren()
    source.value.split('\n').forEach((s, i) => {
      preview.append(i + 1 + '  ')
      for (const token of s
        .split(
          /(\b(?:if|else|for|in|while|def|print|return|int|void|function|const|let|class|public|static|import|var|true|false)\b)/g,
        )
        .entries())
        preview.append(token[0] % 2 ? el('mark', token[1]) : token[1])
      preview.append('\n')
    })
  }
  source.onkeydown = (ev) => {
    if (ev.key === 'Tab' && !ev.shiftKey) {
      ev.preventDefault()
      source.setRangeText('    ', source.selectionStart, source.selectionEnd, 'end')
      source.oninput()
    }
  }
  source.oninput = () => {
    highlight()
    e.language = lang.value
    change([source.value])
  }
  lang.onchange = () => {
    if (!source.value) source.value = p.languages[lang.selectedIndex].starter
    source.oninput()
  }
  highlight()
  return wrap
}
function editor(q, e, change, attach) {
  const m = q.mode,
    out = el('div')
  let marker
  const mark = (x, y, f) => {
    marker?.remove()
    marker = pin(f, x, y, '×')
  }
  const body = statement(
    q,
    m === 'area'
      ? (x, y, f) => {
          mark(x, y, f)
          change({ x, y })
        }
      : null,
  )
  out.append(body)
  if (m === 'area') {
    const x = field('X, %', 'number', e.value.x * 100 || 0),
      y = field('Y, %', 'number', e.value.y * 100 || 0)
    if (e.value.x != null) mark(e.value.x, e.value.y, body.querySelector('figure'))
    out.append(
      'Коснитесь области или задайте координаты',
      line(
        x.label,
        y.label,
        button('Отметить', () => {
          const a = x.value / 100,
            b = y.value / 100
          if (a < 0 || b < 0 || a > 1 || b > 1) throw Error('От 0 до 100')
          mark(a, b, body.querySelector('figure'))
          change({ x: a, y: b })
        }),
      ),
    )
  } else if (m === 'programming') out.append(codeEditor(q, e, change))
  else if (['single', 'multiple', 'picture', 'boolean'].includes(m)) {
    const opts = m === 'boolean' ? ['Верно', 'Неверно'] : q.options
    const inputs = opts.map((s, i) => {
      const f = field(
        s.startsWith('data:image/') ? image(s) : s,
        m === 'multiple' ? 'checkbox' : 'radio',
      )
      f.name = 'answer'
      f.value = m === 'boolean' ? s : String(i + 1)
      f.checked = e.value.includes(f.value)
      f.label.className = 'choice'
      f.onchange = () => change(inputs.filter((f) => f.checked).map((f) => f.value))
      out.append(f.label)
      return f
    })
  } else {
    const fields = Array.from({ length: q.fields }, (_, i) => {
      const title = ['groups', 'match', 'parts'].includes(m)
        ? q.options[i]
        : q.fields > 1
          ? 'Позиция ' + (i + 1)
          : 'Ответ'
      const f = ['order', 'select'].includes(m)
        ? select(title, [['', 'Выберите'], ...q.options.map((s, j) => [j + 1, s])], e.value[i] || '')
        : field(
            title,
            ['essay', 'file', 'manual', 'trace'].includes(m) ? 'area' : 'text',
            e.value[i] || '',
          )
      if (['number', 'range'].includes(m)) f.inputMode = 'decimal'
      f.oninput = () => change(fields.map((f) => f.value))
      out.append(f.label)
      return f
    })
    if (m === 'file') out.append(attach())
  }
  return out
}
function answered(e) {
  return !!e && (!Array.isArray(e.value) || e.value.some((s) => s.trim()))
}
addEventListener('beforeunload', (e) => {
  if (dirty) {
    e.preventDefault()
    e.returnValue = true
  }
})
async function exam(s, t) {
  if (t.ended) return home()
  const key = 'byte-test:' + ctx.account + ':' + s.id + ':' + t.id,
    qs = t.questions,
    ref = { seat: s.id, attempt: t.id }
  const state = el('span', 'Ответ сохранён'),
    clock = el('strong'),
    progress = el('progress'),
    nav = line(),
    place = el('div'),
    feedback = el('p')
  let queue = JSON.parse(localStorage.getItem(key) || 'null') || { version: t.version, items: [] },
    busy = false,
    timeout,
    index = 0,
    stopped = false
  const answers = t.answers
  for (const item of queue.items) answers[item.position] = item.answer
  const done = (i) => answered(answers[i]) || t.files.some((f) => f.position === i)
  const missing = () => qs.flatMap((_, i) => (done(i) ? [] : [i + 1]))
  function persist() {
    dirty = !!queue.items.length
    if (dirty) localStorage.setItem(key, JSON.stringify(queue))
    else localStorage.removeItem(key)
  }
  async function accepted(expired = false) {
    stopped = true
    clearInterval(timer)
    clearTimeout(timeout)
    dirty = false
    localStorage.removeItem(key)
    show(
      panel(
        el('h1', 'Работа принята сервером'),
        expired ? 'Срок истёк. Последние несинхронизированные изменения не вошли в работу.' : '',
        button('К списку', home, 'main'),
      ),
    )
  }
  async function sync() {
    if (busy || stopped) return
    busy = true
    try {
      while (queue.items.length) {
        const item = queue.items[0]
        state.textContent = 'Сохранение…'
        const r = await api('save', { ...ref, ...item, version: queue.version })
        if (r.ended) {
          if (r.accepted) return accepted(r.expired)
          throw Error('Попытка аннулирована')
        }
        queue.version = r.version
        queue.items.shift()
        persist()
        if (item.position === index)
          feedback.textContent = [r.key && 'Ответ · ' + JSON.stringify(r.key), r.explanation]
            .filter(Boolean)
            .join(' ')
      }
      state.textContent = 'Ответ сохранён'
    } catch (e) {
      state.textContent = e.status
        ? 'Ошибка сохранения · ' + e.message
        : 'Нет соединения · ожидается синхронизация'
      if (e.status === 409) {
        stopped = true
        place.prepend(
          button('Загрузить серверную копию', () => {
            if (confirm('Отбросить изменения этой вкладки?')) {
              localStorage.removeItem(key)
              dirty = false
              location.reload()
            }
          }),
        )
      }
    } finally {
      busy = false
    }
  }
  function update() {
    progress.max = qs.length
    progress.value = qs.length - missing().length
    nav.replaceChildren(
      ...qs.map((_, i) => {
        const b = button(
          i + 1 + (answers[i]?.flag ? ' ⚑' : done(i) ? ' ✓' : ''),
          () => draw(i),
          i === index ? 'main' : done(i) ? 'done' : '',
        )
        b.disabled =
          (!t.back && i < index) || (!t.skip && i > index && !done(index)) || (!t.skip && i > index + 1)
        return b
      }),
    )
  }
  function draw(i) {
    index = i
    feedback.textContent = ''
    const q = qs[i],
      e = (answers[i] ??= { value: [] })
    function change(value) {
      e.value = value
      const item = { position: i, answer: structuredClone(e) }
      if (queue.items.length > (busy ? 1 : 0) && queue.items.at(-1).position === i) queue.items.pop()
      queue.items.push(item)
      persist()
      update()
      state.textContent = 'Ожидается синхронизация'
      clearTimeout(timeout)
      timeout = setTimeout(sync, 450)
    }
    const flag = field('Вернуться', 'checkbox', e.flag)
    flag.onchange = () => {
      e.flag = flag.checked
      change(e.value)
    }
    function attach() {
      const file = field('Файл · ' + t.formats.join(', ') + ' до 2 МиБ', 'file')
      file.accept = t.formats
        .map((x) => (x === 'txt' ? 'text/plain' : x === 'stl' ? '.stl' : 'image/' + x))
        .join(',')
      const row = line(
        file.label,
        button('Прикрепить', async () => {
          await sync()
          if (busy || dirty) throw Error('Дождитесь сохранения')
          const payload = await fileText(file.files[0])
          if (busy || dirty) throw Error('Дождитесь сохранения')
          busy = true
          let r
          try {
            r = await api('upload', { ...ref, version: queue.version, position: i, file: payload })
          } finally {
            busy = false
          }
          if (r.ended) {
            if (!r.accepted) throw Error('Попытка аннулирована')
            return accepted(r.expired)
          }
          queue.version = r.version
          t.files.push({ position: i })
          row.replaceChildren('Файл принят')
          update()
        }),
      )
      return doneFile(i) ? 'Файл принят' : row
    }
    const doneFile = (i) => t.files.some((x) => x.position === i)
    const next = button(
      'Далее',
      () => {
        if (t.skip || done(i)) draw(i + 1)
        else throw Error('Введите ответ')
      },
      'main',
    )
    place.replaceChildren(
      panel(
        el('small', 'Вопрос ' + (i + 1) + ' из ' + qs.length + ' · ' + q.points + ' б.'),
        el('h2', q.title),
        editor(q, e, change, attach),
        feedback,
        line(
          flag.label,
          i && t.back ? button('Назад', () => draw(i - 1)) : null,
          i + 1 < qs.length ? next : null,
        ),
      ),
    )
    update()
  }
  const submit = button(
    'Сдать работу',
    async () => {
      await sync()
      if (busy || dirty || stopped) throw Error('Остались несохранённые ответы')
      if (!t.skip && missing().length) throw Error('Ответьте на все вопросы')
      if (!confirm('Пропуски · ' + (missing().join(', ') || 'нет') + '. Сдать работу?')) return
      place.inert = nav.inert = true
      try {
        const r = await api('submit', { ...ref, version: queue.version })
        if (r.accepted) await accepted(dirty)
      } finally {
        place.inert = nav.inert = false
      }
    },
    'main',
  )
  show(el('h2', s.title), box('ticker line', state, clock), progress, place, nav, el('p'), submit)
  draw(t.back ? 0 : t.furthest)
  persist()
  sync()
  let end = Date.now() + Date.parse(t.deadline) - t.now,
    warnings = [600, 300, 60].filter((n) => end - Date.now() > n * 1000)
  let n = 0,
    polling = false,
    paused = false
  async function tick() {
    n++
    if (!navigator.onLine) state.textContent = 'Нет соединения'
    else if (!polling && !busy && !stopped && (n % 15 === 0 || (paused && n % 4 === 0))) {
      polling = true
      try {
        const r = await api('pulse', ref)
        if (r.ended) {
          if (r.accepted) return accepted(dirty)
          throw Error('Попытка аннулирована')
        }
        paused = !!r.paused
        end = Date.now() + Date.parse(r.deadline) - (paused ? Date.parse(r.paused) : r.now)
        place.inert = nav.inert = submit.disabled = paused
        state.textContent = paused
          ? 'Пауза · ответы не принимаются'
          : dirty
            ? 'Ожидается синхронизация'
            : 'Ответ сохранён'
      } catch (e) {
        state.textContent = e.message
      } finally {
        polling = false
      }
    }
    if (paused) return
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000))
    clock.textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')
    if (left <= warnings[0]) error('Осталось минут · ' + warnings.shift() / 60)
    if (!navigator.onLine) state.textContent = 'Нет соединения'
    else if (dirty && n % 4 === 0) sync()
    if (!left && !stopped && !busy && n % 4 === 0)
      try {
        const r = await api('resume', ref)
        if (r.accepted) await accepted(dirty)
        else if (r.deadline) location.reload()
      } catch (e) {
        state.textContent = e.message
      }
  }
  timer = setInterval(tick, 1000)
  tick()
}

const labels = {
  grade: 'Оценка',
  points: 'Баллы',
  percent: 'Процент',
  errors: 'Ошибки',
  answers: 'Свои ответы',
  keys: 'Ключи',
  explanation: 'Пояснения',
  comment: 'Комментарий',
}
function teacher() {
  const actions = line(
    link('Конструктор', '/cabinet/bank#work'),
    button('Назначить работу', create, 'main'),
  )
  const list = grid()
  function filter(name) {
    list.replaceChildren()
    for (const g of ctx.groups) {
      const l = ctx.loads.find((l) => l.id === g.load),
        archived = g.closed || g.withdrawn
      if (
        name === 'Архив'
          ? !archived
          : name === 'Работы на проверку'
            ? !+g.pending
            : name === 'Проведение тестирования'
              ? archived
              : name === 'Назначенные работы'
                ? archived
                : false
      )
        continue
      list.append(
        panel(
          line(
            box(
              'tag',
              g.withdrawn
                ? 'Отозвана'
                : g.closed
                  ? 'Закрыта'
                  : g.paused
                    ? 'Пауза'
                    : Date.parse(g.opens) > Date.now()
                      ? 'Предстоящая'
                      : Date.parse(g.closes) < Date.now()
                        ? 'Истекла'
                        : 'Открыта',
            ),
            l.label,
            l.name,
          ),
          el('h2', g.settings.title),
          g.settings.mode + ' · ' + fmt(g.opens, l.zone),
          el('p', 'Назначено ' + g.n + ' · приступили ' + g.started + ' · завершили ' + g.completed),
          el(
            'p',
            'Отсутствуют ' +
              g.absent +
              ' · на проверке ' +
              g.pending +
              ' · средний балл ' +
              (g.average ?? '—'),
          ),
          button('Ведомость', () => report(g), 'main'),
        ),
      )
    }
    if (!list.children.length) list.append(panel('Нет работ в этом разделе'))
  }
  view.append(
    actions,
    el('p'),
    line(
      ...[
        'Назначенные работы',
        'Проведение тестирования',
        'Работы на проверку',
        'Результаты',
        'Архив',
      ].map((n) => button(n, () => filter(n))),
      button('Аналитика', compare),
    ),
    list,
  )
  filter('Назначенные работы')
}
function create() {
  if (!ctx.works.length) throw Error('Сначала подготовьте редакцию в конструкторе')
  const work = select(
    'Редакция',
    ctx.works.map((w) => [w.id, w.title + ' · № ' + w.id + ' / ' + w.rev]),
  )
  const title = field('Название'),
    minutes = field('Минут', 'number'),
    attempts = field('Попыток', 'number'),
    mode = select('Режим', [
      'Контрольная',
      'Проверочная',
      'Самостоятельная',
      'Домашняя',
      'Диагностическая',
      'Тренировочная',
      'Итоговая',
      'Практическая',
    ])
  const distribution = select('Распределение', [
      ['even', 'Равномерное'],
      ['random', 'Случайное'],
      ['manual', 'Вручную'],
    ]),
    policy = select('Зачёт попыток', [
      ['best', 'Лучшая'],
      ['last', 'Последняя'],
      ['average', 'Средняя'],
      ['teacher', 'Выбор преподавателя'],
    ]),
    publish = select('Публикация', [
      ['manual', 'Вручную'],
      ['auto', 'После проверки'],
      ['class', 'После всего класса'],
      ['time', 'По времени'],
    ]),
    at = field('Публикация по времени устройства', 'datetime-local')
  const checks = (obj, defaults) =>
    Object.entries(obj).map(([k, v]) => [k, field(v, 'checkbox', defaults.includes(k))])
  const options = checks(
      {
        shuffle: 'Перемешать',
        skip: 'Разрешить пропуски',
        back: 'Разрешить возврат',
        change: 'Новый вариант при пересдаче',
      },
      ['skip', 'back'],
    ),
    visible = checks(labels, ['grade', 'points', 'percent']),
    formats = checks({ png: 'PNG', jpeg: 'JPEG', webp: 'WebP', txt: 'TXT', stl: 'STL (ASCII)' }, [
      'png',
      'jpeg',
      'webp',
      'txt',
      'stl',
    ])
  const targetList = el('div')
  let recipients, w
  work.onchange = () => {
    w = ctx.works.find((x) => x.id === +work.value)
    title.value = w.title
    minutes.value = w.minutes
    attempts.value = w.attempts
    targetList.replaceChildren()
    recipients = ctx.loads
      .filter((l) => l.subject === w.subject)
      .map((l) => {
        const enabled = field([l.label, l.name, l.subgroup, l.zone].join(' · '), 'checkbox')
        const date = (ms) =>
          new Date(Date.now() + ms)
            .toLocaleString('sv-SE', { timeZone: l.zone })
            .slice(0, 16)
            .replace(' ', 'T')
        const opens = field('Начало', 'datetime-local', date(0)),
          closes = field('Окончание', 'datetime-local', date(86400000)),
          lesson = select('Урок КТП', [
            ['', 'Без привязки'],
            ...l.lessons.map((x) => [x.number, x.number + ' · ' + x.title]),
          ])
        const people = ctx.students
          .filter((s) => s.load === l.id)
          .map((s) => ({
            id: s.student,
            include: field(s.login, 'checkbox', true),
            variant: select(
              'Вариант',
              Array.from({ length: w.variants }, (_, i) => i + 1),
            ),
          }))
        targetList.append(
          panel(
            enabled.label,
            grid(opens.label, closes.label, lesson.label),
            fold(
              'Состав и варианты · ' + people.length,
              button('Снять все отметки', () => people.forEach((s) => (s.include.checked = false))),
              ...people.map((s) => line(s.include.label, s.variant.label)),
            ),
          ),
        )
        return () =>
          enabled.checked
            ? [
                {
                  load: l.id,
                  opens: opens.value,
                  closes: closes.value,
                  lesson: +lesson.value || undefined,
                  students: people.filter((s) => s.include.checked).map((s) => s.id),
                  variants: Object.fromEntries(people.map((s) => [s.id, +s.variant.value])),
                },
              ]
            : []
      })
  }
  work.onchange()
  const selected = (items) => items.filter(([, f]) => f.checked).map(([k]) => k)
  show(
    el('h1', 'Назначить работу'),
    panel(
      grid(
        ...[work, title, mode, minutes, attempts, distribution, policy, publish, at].map((f) => f.label),
      ),
      line(...options.map(([, f]) => f.label)),
      el('h3', 'Показывать ученику'),
      line(...visible.map(([, f]) => f.label)),
      el('small', 'В тренировке выбранные ключи и пояснения видны после сохранения ответа.'),
      el('h3', 'Вложения'),
      line(...formats.map(([, f]) => f.label)),
    ),
    el('h2', 'Получатели и сроки'),
    targetList,
    button(
      'Назначить',
      async () => {
        const targets = recipients.flatMap((f) => f())
        if (!targets.length) throw Error('Выберите класс')
        await api('assign', {
          item: w.id,
          rev: w.rev,
          targets,
          settings: {
            title: title.value,
            mode: mode.value,
            minutes: +minutes.value,
            attempts: +attempts.value,
            distribution: distribution.value,
            policy: policy.value,
            publish: publish.value,
            at: at.value ? new Date(at.value).toISOString() : undefined,
            formats: selected(formats),
            visible: selected(visible),
            ...Object.fromEntries(options.map(([k, f]) => [k, f.checked])),
          },
        })
        await home()
      },
      'main',
    ),
  )
}
function table(rows, cols, action) {
  const t = el(
    'table',
    el('thead', el('tr', ...cols.map((k) => el('th', k)), action ? el('th', 'Действия') : null)),
  )
  for (const r of rows)
    t.append(
      el(
        'tr',
        ...cols.map((k) =>
          el(
            'td',
            k === 'Статус' ? box(r[k] === 'Проверено' ? 'tag' : 'tag warn', r[k]) : (r[k] ?? '—'),
          ),
        ),
        action ? el('td', action(r)) : null,
      ),
    )
  return box('scroll', t)
}
const compact = ['ФИО', 'Класс', 'Дата', 'Предмет', 'Тема', 'Оценка']
function exportsFor(deliveries, rows, analytics = false, by) {
  const cols = field(
    'Столбцы по порядку, через запятую',
    'text',
    Object.keys(rows()[0] || {}).join(', '),
  )
  return fold(
    'Экспорт ведомости',
    cols.label,
    line(
      button('Для журнала', () => (cols.value = compact.join(', '))),
      ...['xlsx', 'csv', 'pdf', 'json'].map((format) =>
        button(format.toUpperCase(), () =>
          api(
            'export',
            {
              deliveries: deliveries(),
              ids: analytics ? undefined : rows().map((r) => r.ID),
              analytics,
              by,
              columns: cols.value.split(',').map((s) => s.trim()),
              format,
            },
            'results.' + format,
          ),
        ),
      ),
    ),
  )
}
async function report(g) {
  const delivery = g.id,
    call = (op, data = {}) => api(op, { delivery, ...data })
  const data = await call('report')
  const action = (name, op, args = () => ({})) =>
    button(name, async () => {
      const d = args()
      if (!d || !confirm(name + '?')) return
      await call(op, d)
      ctx = await api('list')
      await report(ctx.groups.find((x) => x.id === delivery))
    })
  const extend = (seat) => () => ({ minutes: Number(prompt('Сколько минут добавить?')), seat })
  const control = line(
    action('Открыть', 'open'),
    action('Закрыть', 'close'),
    action(g.paused ? 'Возобновить' : 'Пауза', g.paused ? 'continue' : 'pause'),
    action('Продлить', 'extend', extend()),
    action('Отозвать назначение', 'withdraw'),
    action('Опубликовать', 'publish'),
    action('Скрыть результаты', 'revoke'),
  )
  const search = field('Поиск'),
    status = select('Статус', ['Все', ...new Set(data.rows.map((r) => r.Статус))]),
    sort = select('Порядок', ['ФИО', 'Логин', 'Вариант', 'Оценка', 'Статус']),
    out = el('div'),
    count = el('strong')
  const rows = () =>
    data.rows
      .filter(
        (r) =>
          (r.ФИО + ' ' + r.Логин).toLowerCase().includes(search.value.toLowerCase()) &&
          (status.value === 'Все' || r.Статус === status.value),
      )
      .sort((a, b) =>
        String(a[sort.value]).localeCompare(String(b[sort.value]), 'ru', { numeric: true }),
      )
  const render = () => {
    const list = rows()
    count.textContent = 'Строк · ' + list.length + ' · по полю «' + sort.value + '»'
    out.replaceChildren(
      table(
        list,
        [
          '№',
          'ФИО',
          'Класс',
          'Вариант',
          'Статус',
          'Ответов',
          'Осталось',
          'Попытки',
          'Баллы',
          'Максимум',
          'Процент',
          'Оценка',
          'Начало',
          'Конец',
          'Секунды',
          'Верно',
          'Частично',
          'Неверно',
          'Пропущено',
          'Проверить',
          'Активность',
          'Связь',
          'Комментарий',
          'Источник',
        ],
        (r) =>
          line(
            button('Проверить', () => review(g, [r])),
            button('Статус', async () => {
              const value = prompt(
                'Введите статус или оставьте пустым для сброса · Отсутствовал, Освобождён, Требуется повторная сдача, Техническая проблема',
              )
              if (value !== null) {
                await call('status', { seat: r.ID, status: value })
                await report(g)
              }
            }),
            action('+ время', 'extend', extend(r.ID)),
            action('Пересдача', 'retry', () => ({ seat: r.ID, reason: prompt('Причина') })),
          ),
      ),
    )
  }
  search.oninput = status.onchange = sort.onchange = render
  render()
  const stats = el('div', table([data.stats], Object.keys(data.stats)))
  const items = data.items.length
    ? fold(
        'Сложные вопросы · от меньшей успешности к большей',
        table(data.items, Object.keys(data.items[0])),
        line(
          ...['xlsx', 'pdf'].map((format) =>
            button(format.toUpperCase(), () =>
              api(
                'export',
                { deliveries: [delivery], columns: Object.keys(data.items[0]), items: true, format },
                'items.' + format,
              ),
            ),
          ),
        ),
      )
    : null
  const auto = field('Обновлять каждые 20 секунд', 'checkbox')
  const copy = button('Копировать оценки', async () => {
    const list = rows()
    if (
      confirm(
        'Строк · ' + list.length + '\n' + list.map((r) => r.ФИО + ' · ' + (r.Оценка ?? '—')).join('\n'),
      )
    )
      await navigator.clipboard.writeText(list.map((r) => r.Оценка ?? '').join('\n'))
  })
  const question = select(
    'Задание',
    Array.from(new Map(data.refs.map((r) => [r.id + '.' + r.rev, r.title || '№ ' + r.id])).entries()),
  )
  show(
    el('h1', g.settings.title),
    control,
    stats,
    items,
    panel(
      line(search.label, status.label, sort.label, auto.label),
      line(count, copy),
      line(
        question.label,
        button('Проверить вопрос у класса', () =>
          review(
            g,
            rows().filter((r) => r.Попытки),
            question.value,
          ),
        ),
      ),
      out,
    ),
    exportsFor(() => [delivery], rows),
    paper(g, data, call),
    fold(
      'История',
      ...data.history.map((h) =>
        el(
          'p',
          fmt(h.stamp) + ' · ' + h.action + ' · ' + (h.actor ?? 'сервер'),
          h.change
            ? el('span', ' · ' + h.change.old + ' → ' + h.change.points + ' · ' + h.change.reason)
            : null,
          h.batch && ['paper', 'import'].includes(h.action)
            ? action('Откатить партию', 'undo', () => ({ batch: h.batch }))
            : null,
        ),
      ),
    ),
  )
  timer = setInterval(async () => {
    if (auto.checked && !document.hidden)
      try {
        const next = await call('report')
        data.rows = next.rows
        render()
        stats.replaceChildren(table([next.stats], Object.keys(next.stats)))
      } catch (e) {
        error(e)
      }
  }, 20000)
}
function paper(g, data, call) {
  const marks = field('Ввод оценок вместо баллов', 'checkbox'),
    replace = field('Подтверждаю замену бумажных результатов', 'checkbox')
  const fields = data.rows
    .filter((r) => !r.Попытки)
    .map((r) => ({ seat: r.ID, input: field(r.ФИО + ' · ' + (r.Баллы ?? '—')) }))
  fields.forEach(
    ({ input }, i) =>
      (input.onkeydown = (e) => {
        if (e.key === 'Enter') fields[i + 1]?.input.focus()
      }),
  )
  const file = field('CSV или XLSX', 'file'),
    page = field('Номер листа', 'number', 1),
    login = field('Столбец логина', 'number', 1),
    score = field('Столбец результата', 'number', 2),
    out = el('div')
  const flags = () => ({ marks: marks.checked, replace: replace.checked })
  const preview = button('Предпросмотр импорта', async () => {
    const d = {
      ...flags(),
      file: await fileText(file.files[0]),
      format: file.files[0].name.split('.').pop().toLowerCase(),
      login: login.value - 1,
      score: score.value - 1,
      page: page.value - 1,
    }
    const r = await call('preview', d)
    out.replaceChildren(
      el('p', 'Листов · ' + r.pages + ' · ' + r.header.join(' / ')),
      table(r.preview, ['login', 'points', 'grade', 'replace']),
      button(
        'Подтвердить импорт',
        async () => {
          await call('import', d)
          await report(g)
        },
        'main',
      ),
    )
  })
  const url = '/cabinet/bank/preview?id=' + g.item + '&rev=' + g.rev
  const variants =
    ctx.works.find((w) => w.id === g.item)?.variants || Math.max(1, ...data.rows.map((r) => r.Вариант))
  return fold(
    'Бумажная работа и импорт',
    ...Array.from({ length: variants }, (_, i) =>
      line(
        link('Печать варианта ' + (i + 1), url + '&variant=' + (i + 1)),
        link('Бланк', url + '&view=sheet&variant=' + (i + 1)),
      ),
    ),
    marks.label,
    replace.label,
    fold(
      'Ввод вручную',
      grid(...fields.map((f) => f.input.label)),
      button('Записать', async () => {
        await call('paper', {
          ...flags(),
          values: fields
            .filter((f) => f.input.value)
            .map((f) => ({ seat: f.seat, value: f.input.value })),
        })
        await report(g)
      }),
    ),
    line(file.label, page.label, login.label, score.label),
    preview,
    out,
  )
}

async function review(g, rows, index) {
  const anonymous = field('Скрыть имена', 'checkbox', true)
  const body = el('div'),
    delivery = g.id
  show(
    line(
      button('← Ведомость', () => report(g)),
      anonymous.label,
    ),
    body,
  )
  for (const row of rows) {
    const seat = row.ID,
      attempts = await api('review', { delivery, seat })
    for (const t of attempts) {
      const ref = { delivery, seat, attempt: t.id }
      const name = el('h2', row.ФИО)
      name.hidden = anonymous.checked
      anonymous.addEventListener('change', () => (name.hidden = anonymous.checked))
      const total = el('p')
      const update = () => {
        total.textContent =
          (t.result.pending ? 'Предварительно · ' : '') +
          t.result.points +
          ' / ' +
          t.result.max +
          ' · ' +
          t.result.percent.toFixed(2) +
          ' % · ' +
          t.result.grade +
          ' · пропусков ' +
          t.result.skipped +
          ' · на проверке ' +
          t.result.pending
      }
      update()
      body.append(
        name,
        line(
          'Попытка ' + t.ordinal + ' · вариант ' + t.variant,
          button('Зачесть', async () => {
            await api('choose', ref)
            await report(g)
          }),
          button('Аннулировать', async () => {
            const reason = prompt('Причина')
            if (reason) {
              await api('invalidate', { ...ref, reason })
              await report(g)
            }
          }),
        ),
        total,
      )
      for (const [i, q] of t.questions.entries()) {
        if (index !== undefined && t.refs[i].id + '.' + t.refs[i].rev !== index) continue
        const m = t.result.marks[i],
          points = field('Баллы из ' + q.points, 'number', m.points ?? ''),
          comment = field('Комментарий ученику', 'text', m.comment || ''),
          note = field('Внутренняя заметка', 'text', m.note || ''),
          reason = field('Причина пересмотра')
        const rubric = q.criteria.map((c, j) =>
          field(c.label + ' · из ' + c.points, 'number', m.rubric?.[j] ?? ''),
        )
        const state = el('span'),
          file = t.files.find((f) => f.position === i)
        const save = async () => {
          if (!points.value) throw Error('Введите балл')
          const parts = rubric.some((f) => f.value) ? rubric.map((f) => Number(f.value)) : undefined
          if (parts && rubric.some((f) => !f.value)) throw Error('Заполните все критерии')
          const r = await api('mark', {
            ...ref,
            rubric: parts,
            position: i,
            points: +points.value,
            version: t.version,
            comment: comment.value,
            note: note.value,
            reason: reason.value,
          })
          t.version = r.version
          t.result = r.result
          update()
          state.textContent = 'Сохранено'
          reason.value = ''
        }
        let timeout
        for (const f of [points, comment, note, reason])
          f.oninput = () => {
            clearTimeout(timeout)
            state.textContent = 'Изменено'
            timeout = setTimeout(() => save().catch((e) => (state.textContent = e.message)), 1200)
          }
        for (const f of rubric)
          f.oninput = () => {
            points.value =
              Math.round(
                ((q.points * rubric.reduce((n, x) => n + Number(x.value), 0)) /
                  q.criteria.reduce((n, x) => n + x.points, 0) +
                  Number.EPSILON) *
                  100,
              ) / 100
            points.oninput()
          }
        const section = panel(
          el('h3', q.title),
          statement(q),
          el('pre', answerText(t.answers[i])),
          file
            ? button('Скачать ответ', () =>
                api('file', { ...ref, position: i }, 'answer.' + file.format),
              )
            : null,
          fold('Эталон и тесты', el('pre', JSON.stringify(q.program ?? q.box ?? q.answers, null, 2))),
          grid(...rubric.map((f) => f.label)),
          grid(points.label, comment.label, note.label, reason.label),
          line(
            ...['Отлично', 'Проверьте вычисления', 'Обоснуйте ответ'].map((s) =>
              button(s, () => {
                comment.value = s
                comment.oninput()
              }),
            ),
          ),
          line(
            button(
              'Сохранить и далее',
              async () => {
                clearTimeout(timeout)
                await save()
                section.nextElementSibling?.scrollIntoView()
              },
              'main',
            ),
            state,
          ),
        )
        body.append(section)
      }
    }
  }
  if (!body.children.length) body.append(panel('Нет завершённых попыток'))
}
async function compare() {
  const start = field('С даты', 'date'),
    end = field('По дату', 'date'),
    subject = select('Предмет', ['Все', ...new Set(ctx.loads.map((l) => l.name))]),
    mode = select('Режим', ['Все', ...new Set(ctx.groups.map((g) => g.settings.mode))])
  const by = select('Сравнить по полю', [
    'Назначение',
    'Класс',
    'Параллель',
    'Предмет',
    'Тема',
    'Раздел',
    'Вариант',
    'Дата',
    'Работа',
  ])
  const groups = ctx.groups.map((g) => {
    const l = ctx.loads.find((x) => x.id === g.load)
    return {
      g,
      l,
      f: field(
        l.label + ' · ' + l.name + ' · ' + g.settings.title + ' · ' + fmt(g.opens, l.zone),
        'checkbox',
        true,
      ),
    }
  })
  const body = el('div')
  show(
    el('h1', 'Сравнение результатов'),
    grid(start.label, end.label, subject.label, mode.label, by.label),
    ...groups.map((x) => x.f.label),
    button(
      'Сравнить',
      async () => {
        const ids = [],
          all = [],
          results = []
        for (const { g, l, f } of groups) {
          const day = new Date(g.opens).toLocaleDateString('sv-SE', { timeZone: l.zone })
          if (
            !f.checked ||
            (start.value && start.value > day) ||
            (end.value && end.value < day) ||
            (subject.value !== 'Все' && subject.value !== l.name) ||
            (mode.value !== 'Все' && mode.value !== g.settings.mode)
          )
            continue
          ids.push(g.id)
          const r = await api('report', { delivery: g.id })
          results.push({ Работа: g.settings.title, Класс: l.label, ...r.stats })
          all.push(...r.rows)
        }
        if (!results.length) throw Error('Выберите назначения')
        const grouping = by.value === 'Назначение' ? undefined : by.value
        if (grouping)
          results.splice(0, results.length, ...(await api('compare', { deliveries: ids, by: grouping })))
        if (!results.length) throw Error('Нет участников')
        body.replaceChildren(
          table(results, Object.keys(results[0])),
          ...results.map((r) => {
            const bar = el('meter')
            bar.max = 100
            bar.value = r['Выполнение, %']
            return panel(
              (grouping ? r.Режим + ' · ' + r[grouping] : r.Класс + ' · ' + r.Работа) +
                ' · ' +
                bar.value +
                ' %',
              bar,
            )
          }),
          el(
            'p',
            'Выполнение — доля проверенных среди назначенных. Средние по проверенным. Успеваемость и качество — доли оценок от 3 и от 4 среди числовых оценок 2–5.',
          ),
          exportsFor(
            () => ids,
            () => results,
            true,
            grouping,
          ),
          el('h2', 'По ученикам'),
          exportsFor(
            () => ids,
            () => all,
          ),
        )
      },
      'main',
    ),
    body,
  )
}
home().catch(error)
