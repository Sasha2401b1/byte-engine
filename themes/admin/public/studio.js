const $ = (id) => document.getElementById(id),
  uid = () => crypto.randomUUID(),
  clone = structuredClone
const base = document.querySelector('[name=base]').content,
  root = base + '/studio',
  csrf = document.querySelector('[name=csrf]').content
const narrow = matchMedia('(max-width:1000px)')
let config,
  prefs,
  record,
  p,
  idx = 0,
  dialog,
  tab = 'page',
  jobs = [],
  selected = new Set(),
  attached = [],
  history = [],
  scale = 1,
  dirty = 0,
  timer,
  writing,
  conflict = false,
  previewId = 0
const current = () => p.pages[idx],
  file = (id) => root + '/file/' + id
function note(s = '') {
  $('alert').hidden = !s
  $('alert').textContent = s
}
function fail(e) {
  if ($('modal').open) $('content').prepend(el('p', e.message))
  else note(e.message)
  if (!navigator.onLine) $('state').textContent = 'Нет связи'
}
window.addEventListener('unhandledrejection', (e) => fail(e.reason))
function run(fn) {
  return async (e) => {
    try {
      note()
      await fn(e)
    } catch (err) {
      fail(err)
    }
  }
}
function on(id, fn) {
  $(id).onclick = run(fn)
}
function el(tag, text = '', cls = '') {
  const e = document.createElement(tag)
  e.className = cls
  e.textContent = text
  return e
}
function btn(label, fn) {
  const b = el('button', label)
  b.onclick = run(fn)
  return b
}
function img(hash) {
  const a = el('img')
  a.src = file(hash)
  a.loading = 'lazy'
  a.alt = 'Рисунок'
  return a
}
function select(items, value, fn) {
  const e = el('select')
  for (const [v, label] of items) e.add(new Option(label, v))
  e.value = value
  e.onchange = () => fn(e.value)
  return e
}
function field(name, value, fn, type = 'text') {
  const l = el('label', name),
    e = el(type === 'area' ? 'textarea' : 'input')
  if (type === 'area') e.rows = 3
  else e.type = type
  if (type === 'checkbox') e.checked = value
  else e.value = value ?? ''
  e.oninput = () => fn(type === 'checkbox' ? e.checked : type === 'number' ? Number(e.value) : e.value)
  l.append(e)
  return l
}
function picker(label, fn) {
  const l = el('label', label, 'file'),
    e = el('input')
  e.type = 'file'
  e.accept = 'image/png,image/jpeg,image/webp'
  e.onchange = run(async () => {
    if (e.files.length) await fn(await upload(e.files[0]))
  })
  l.append(e)
  return l
}
function modal(title, ...content) {
  $('content').replaceChildren(el('h1', title), ...content)
  if (!$('modal').open) $('modal').showModal()
}
function close() {
  $('modal').close()
}
on('close', close)
async function api(path, data, binary = false) {
  const upload = data instanceof Blob
  const response = await fetch(root + '/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: {
      'x-csrf-token': csrf,
      ...(data === undefined
        ? {}
        : { 'content-type': upload ? 'application/octet-stream' : 'application/json' }),
    },
    body: upload ? data : JSON.stringify(data),
  })
  if (!response.ok) {
    const e = Error((await response.json()).error)
    e.status = response.status
    throw e
  }
  return binary ? response.blob() : response.json()
}
async function upload(data) {
  return (await api('image', data)).sha
}
function page() {
  return { id: uid(), layers: [], script: '', art: '', mask: '', approved: false, sources: [] }
}
function conversation(name = 'Новый диалог', page) {
  return {
    id: uid(),
    page,
    name,
    messages: [],
    summary: '',
    model: prefs.chatModel || '',
    pinned: false,
    archived: false,
  }
}
function blank(scope = 'issue') {
  return {
    scope,
    name: scope === 'general' ? 'Общий чат' : 'Новый выпуск',
    series: 'Новая серия',
    story: 'Первая история',
    subject: 'it',
    grade: 5,
    number: 1,
    plan: '',
    script: '',
    previous: '',
    confirmed: false,
    unfinished: '',
    topic: '',
    refs: [],
    facts: [],
    pages: [page()],
    chats: [conversation()],
  }
}
function remember() {
  if (!record) return
  Object.assign(prefs, { project: record.id, page: current()?.id, dialog: dialog?.id })
  return api('prefs', prefs)
}
async function load(id) {
  await maskSave
  if (dirty) await flush()
  record = await api('project/' + id)
  p = record.body
  history = []
  conflict = false
  dirty = 0
  jobs = []
  idx = Math.max(
    0,
    p.pages.findIndex((a) => a.id === prefs.page),
  )
  dialog = p.chats.find((a) => a.id === prefs.dialog) || p.chats[0]
  if (!dialog) {
    dialog = conversation()
    p.chats.push(dialog)
  }
  selected.clear()
  attached = []
  $('projects').value = id
  $('state').textContent = 'Сохранено · ' + record.rev
  $('prompt').value = sessionStorage.getItem('draft' + record.id + ':' + dialog.id) || ''
  draw()
  await remember()
  await poll()
}
async function create(body) {
  if (dirty) await flush()
  const r = await api('save', { body })
  await list()
  await load(r.id)
  close()
  show(body.scope === 'issue' ? 'page' : 'chat')
}
async function list() {
  config = await api('list')
  prefs = config.prefs
  $('projects').replaceChildren(...config.projects.map((x) => new Option(x.name + ' · v' + x.rev, x.id)))
  $('apiNote').textContent = config.ai
    ? 'Перед отправкой проверьте контекст и резерв.'
    : 'OpenAI выключен или нет ключа. Доступны ручная работа и запись сообщений.'
  $('driveNote').textContent = config.folder
    ? 'Закрытая папка подключена'
    : config.drive
      ? 'Подключите закрытую папку'
      : 'Для подключения нужны настройки Google OAuth на сервере.'
}
function snapshot() {
  history.push(clone(p))
  if (history.length > 30) history.shift()
}
function change(pageEdit = false) {
  if (pageEdit && current()) current().approved = false
  dirty++
  $('state').textContent = 'Сохраняю…'
  clearTimeout(timer)
  timer = setTimeout(() => flush().catch(fail), 650)
  if (pageEdit) {
    $('approve').textContent = 'Утвердить страницу'
    scheduleRender()
  }
}
async function flush() {
  if (conflict) throw Error('Сначала разрешите конфликт версий')
  if (writing) {
    await writing
    return flush()
  }
  if (!dirty) return
  const n = dirty
  writing = api('save', { id: record.id, rev: record.rev, body: p })
  try {
    const r = await writing
    record.rev = r.rev
    if (r.syncError) note('Сохранено на сервере. Повторите копирование на Диск.')
    dirty -= n
    $('state').textContent = 'Сохранено · ' + r.rev
    $('projects').selectedOptions[0].textContent = p.name + ' · v' + r.rev
  } catch (e) {
    if (e.status === 409) {
      conflict = true
      $('state').textContent = 'Конфликт версий'
      const remote = await api('project/' + record.id)
      modal(
        'Сравните изменения',
        el('pre', JSON.stringify({ здесь: p, сервер: remote.body }, null, 2)),
        btn('Открыть серверную версию', () => {
          dirty = 0
          close()
          return load(record.id)
        }),
        btn('Сохранить мою копию', () => {
          dirty = 0
          return create({ ...p, name: p.name + ' · копия' })
        }),
      )
    } else $('state').textContent = 'Нет связи · повторить'
    throw e
  } finally {
    writing = null
  }
  if (dirty) return flush()
}
window.onbeforeunload = (e) => {
  if (dirty) {
    e.preventDefault()
    e.returnValue = ''
  }
}
window.ononline = () => {
  if (dirty) flush().catch(fail)
  else if (record && !conflict) $('state').textContent = 'Сохранено · ' + record.rev
}
window.visualViewport?.addEventListener('resize', () => {
  if (narrow.matches && document.activeElement === $('prompt'))
    $('prompt').scrollIntoView({ block: 'center' })
})
window.onoffline = () => {
  $('state').textContent = 'Нет связи'
}
$('state').onclick = () => flush()
function show(name) {
  tab = name
  const center = ['chat', 'page'].includes(tab) ? 'page' : tab
  for (const n of ['page', 'chat', 'refs', 'memory', 'issue'])
    $(n).hidden = narrow.matches ? tab !== n : n !== center && n !== 'chat'
  $('rail').hidden = narrow.matches && tab !== 'page'
  document
    .querySelectorAll('[data-tab]')
    .forEach((b) => b.setAttribute('aria-current', String(b.dataset.tab === tab)))
  if (tab === 'chat' && !narrow.matches) document.querySelector('main').classList.remove('compact')
  if (name === 'issue') issue()
  if (name === 'memory') memory()
  if (name === 'refs') refs()
}
narrow.onchange = () => show(tab)
for (const b of document.querySelectorAll('[data-tab]')) b.onclick = () => show(b.dataset.tab)
function draw() {
  show(tab)
  thumbs()
  editor()
  chat()
  refs()
  memory()
  issue()
  drawJobs()
}
function thumbs() {
  $('thumbs').replaceChildren(
    ...p.pages.map((v, i) => {
      const b = btn(i + 1 + (v.approved ? ' ✓' : ''), () => go(i))
      b.setAttribute('aria-current', String(i === idx))
      const candidate = jobs.find((j) => j.page === v.id && j.result?.image && j.status === 'done')
      if (v.art) b.prepend(img(v.art))
      if (candidate && candidate.result.image !== v.art)
        b.append(el('small', 'Вариант'), img(candidate.result.image))
      return b
    }),
  )
}
function go(i) {
  idx = Math.max(0, Math.min(p.pages.length - 1, i))
  show('page')
  thumbs()
  editor()
  remember()
}
function move(delta) {
  const j = idx + delta
  if (j < 0 || j >= p.pages.length) return
  snapshot()
  p.pages.splice(j, 0, p.pages.splice(idx, 1)[0])
  change()
  go(j)
}
function insert(copy = false) {
  if (p.pages.length >= 64) throw Error('До 64 страниц')
  snapshot()
  const a = copy ? { ...clone(current()), id: uid(), approved: false } : page()
  p.pages.splice(idx + 1, 0, a)
  change()
  go(idx + 1)
}
on('add', () => insert())
on('duplicate', () => insert(true))
on('left', () => move(-1))
on('right', () => move(1))
on('remove', () => {
  if (p.pages.length === 1) return note('Оставьте одну страницу')
  snapshot()
  p.pages.splice(idx, 1)
  change()
  go(idx)
})
on('undo', () => {
  if (!history.length) return versions()
  const id = dialog.id
  p = history.pop()
  idx = Math.min(idx, p.pages.length - 1)
  dialog = p.chats.find((x) => x.id === id) || p.chats[0]
  change()
  draw()
})
on('prev', () => go(idx - 1))
on('next', () => go(idx + 1))
on('approve', async () => {
  const page = current()
  await maskSave
  if (page !== current()) return
  snapshot()
  current().approved = !current().approved
  change()
  thumbs()
  editor()
  await flush()
})
$('art').onchange = run(async (e) => {
  const a = current()
  if (!e.target.files.length) return
  const hash = await upload(e.target.files[0])
  snapshot()
  a.art = hash
  a.mask = ''
  a.model = ''
  a.sources = []
  a.approved = false
  e.target.value = ''
  change()
  editor()
  thumbs()
})
let renderTimer
function scheduleRender() {
  clearTimeout(renderTimer)
  renderTimer = setTimeout(() => paint().catch(fail), 220)
}
async function paint() {
  const n = ++previewId
  const b = await api('render', current(), true)
  if (n !== previewId) return
  const image = $('picture')
  URL.revokeObjectURL(image.src)
  image.src = URL.createObjectURL(b)
}
function editor() {
  const a = current()
  if (!a) return
  $('counter').textContent = idx + 1 + ' / ' + p.pages.length
  $('scene').value = a.script
  $('scene').oninput = (e) => {
    a.script = e.target.value
    change(true)
  }
  $('approve').textContent = a.approved ? 'Утверждено ✓' : 'Утвердить страницу'
  $('layers').replaceChildren(
    ...a.layers.map((l, i) => {
      const div = el('article'),
        grid = el('div', '', 'grid')
      const update = (k, v) => {
        l[k] = v
        change(true)
      }
      const overflow = el('small')
      function check() {
        overflow.textContent =
          l.text.split('\n').some((x) => x.length * l.size * 0.62 > l.w) ||
          l.text.split('\n').length * l.size * 1.2 > l.h
            ? 'Текст может выходить за границы'
            : ''
      }
      if (l.type === 'picture') div.append(picker('Выбрать рисунок', (id) => update('image', id)))
      else
        div.append(
          field(
            'Слой ' + (i + 1),
            l.text,
            (v) => {
              update('text', v)
              check()
            },
            'area',
          ),
        )
      for (const [k, name] of Object.entries({
        x: 'X',
        y: 'Y',
        w: 'Ширина',
        h: 'Высота',
        size: 'Кегль',
      }))
        grid.append(
          field(
            name,
            l[k],
            (v) => {
              update(k, v)
              check()
            },
            'number',
          ),
        )
      grid.append(field('Цвет', l.color, (v) => update('color', v), 'color'))
      div.append(
        grid,
        overflow,
        select(
          ['DejaVu Sans', 'DejaVu Serif', 'DejaVu Sans Mono'].map((n) => [n, n]),
          l.font,
          (v) => update('font', v),
        ),
      )
      const reorder = (j) => {
        if (j < 0 || j >= a.layers.length) return
        snapshot()
        a.layers.splice(i, 1)
        a.layers.splice(j, 0, l)
        change(true)
        editor()
      }
      div.append(
        btn('↑', () => reorder(i - 1)),
        btn('↓', () => reorder(i + 1)),
        btn('Убрать', () => {
          snapshot()
          a.layers.splice(i, 1)
          change(true)
          editor()
        }),
      )
      check()
      return div
    }),
  )
  paint()
  mask.clearRect(0, 0, 1200, 900)
  if (a.mask) {
    const im = img(a.mask)
    im.loading = 'eager'
    im.onload = () => {
      if (a === current() && a.mask) mask.drawImage(im, 0, 0)
    }
  }
}
on('layer', () => {
  snapshot()
  current().layers.push({
    type: $('layerType').value,
    text: '',
    x: 120,
    y: 110,
    w: 500,
    h: 180,
    size: 34,
    font: 'DejaVu Sans',
    color: '#10244a',
  })
  change(true)
  editor()
})
const canvas = $('mask'),
  mask = canvas.getContext('2d'),
  viewport = $('viewport'),
  pointers = new Map()
let start, last, distance, box
function zoom(v) {
  scale = Math.min(5, Math.max(1, v))
  $('sheet').style.width = scale * 100 + '%'
  $('zoom').textContent = Math.round(100 * scale) + '%'
}
on('plus', () => zoom(scale + 0.25))
on('minus', () => zoom(scale - 0.25))
on('zoom', () => zoom(1))
on('full', () => (document.fullscreenElement ? document.exitFullscreen() : viewport.requestFullscreen()))
function xy(e) {
  const r = canvas.getBoundingClientRect()
  return [((e.clientX - r.left) * 1200) / r.width, ((e.clientY - r.top) * 900) / r.height]
}
function dist() {
  const [a, b] = pointers.values()
  return Math.hypot(a[0] - b[0], a[1] - b[1])
}
canvas.onpointerdown = (e) => {
  canvas.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId, [e.clientX, e.clientY])
  if (pointers.size === 2) {
    distance = dist()
    start = null
    return
  }
  start = xy(e)
  last = [e.clientX, e.clientY]
  box = mask.getImageData(0, 0, 1200, 900)
  mask.beginPath()
  mask.moveTo(...start)
}
canvas.onpointermove = (e) => {
  if (!pointers.has(e.pointerId)) return
  pointers.set(e.pointerId, [e.clientX, e.clientY])
  if (pointers.size === 2) {
    const n = dist()
    zoom((scale * n) / Math.max(1, distance))
    distance = n
    return
  }
  if (!start) return
  const [x, y] = xy(e),
    tool = $('tool').value
  if (tool === 'pan') {
    viewport.scrollBy(last[0] - e.clientX, last[1] - e.clientY)
    last = [e.clientX, e.clientY]
    return
  }
  mask.globalCompositeOperation = tool === 'erase' ? 'destination-out' : 'source-over'
  mask.fillStyle = mask.strokeStyle = '#e14260'
  mask.lineWidth = 44
  mask.lineCap = 'round'
  if (tool === 'box') {
    mask.putImageData(box, 0, 0)
    mask.fillRect(...start, x - start[0], y - start[1])
  } else {
    mask.lineTo(x, y)
    mask.stroke()
  }
  mask.globalCompositeOperation = 'source-over'
}
let maskSave = Promise.resolve()
canvas.onpointercancel = canvas.onpointerup = (e) => {
  pointers.delete(e.pointerId)
  if (start && $('tool').value !== 'pan') {
    snapshot()
    const a = current()
    const blob = new Promise((resolve) => canvas.toBlob(resolve))
    maskSave = maskSave
      .then(async () => {
        a.mask = await upload(await blob)
        a.approved = false
        change()
      })
      .catch(fail)
  }
  start = null
}
on('clear', async () => {
  await maskSave
  snapshot()
  current().mask = ''
  mask.clearRect(0, 0, 1200, 900)
  change(true)
})
function issue() {
  $('meta').replaceChildren(
    ...Object.entries({
      name: 'Название',
      series: 'Серия',
      story: 'Сюжет',
      number: '№ выпуска',
      topic: 'Тема КТП',
      plan: 'План и раскадровка',
      script: 'Сценарий и диалоги',
      scriptApproved: 'Сценарий утверждён',
      previous: 'Что было раньше',
      confirmed: 'Сводка утверждена',
      unfinished: 'Открытые линии',
    }).map(([k, label]) =>
      field(
        label,
        p[k],
        (v) => {
          p[k] = v
          if (k === 'script') {
            p.scriptApproved = false
            $('meta').querySelector('input[type=checkbox]').checked = false
          }
          change()
        },
        k === 'number'
          ? 'number'
          : ['confirmed', 'scriptApproved'].includes(k)
            ? 'checkbox'
            : ['name', 'series', 'story'].includes(k)
              ? 'text'
              : 'area',
      ),
    ),
  )
  $('meta').prepend(
    select(
      config.subjects.map((x) => [x.id, x.name]),
      p.subject,
      (v) => {
        p.subject = v
        change()
      },
    ),
    select(
      config.grades.map((x) => [x.id, x.id + ' класс']),
      p.grade,
      (v) => {
        p.grade = +v
        change()
      },
    ),
  )
  if (p.lesson) $('meta').prepend(el('p', 'Урок КТП №' + p.lesson))
  $('manage').hidden = !record.material
  $('manage').href = base + '#material=' + record.material
  $('sync').textContent = record.sync ? 'Остановить синхронизацию' : 'Включить синхронизацию'
}
$('projects').onchange = run((e) => load(e.target.value))
on('new', () =>
  modal(
    'Начать работу',
    btn('Пустой выпуск', () => create(blank())),
    btn('Обсудить серию', () => create(blank('series'))),
    btn('Общий чат', () => create(blank('general'))),
  ),
)
on('clone', () => create({ ...clone(p), name: p.name + ' · копия' }))
on('continue', () => {
  const n = blank()
  Object.assign(n, {
    name: p.series + ' · ' + (p.number + 1),
    series: p.series,
    story: p.story,
    subject: p.subject,
    grade: p.grade,
    number: p.number + 1,
    previous: p.confirmed && p.facts.every((f) => f.active && !f.secret) ? p.previous : '',
    confirmed: p.confirmed && p.facts.every((f) => f.active && !f.secret),
    facts: clone(p.facts.filter((f) => f.active && ['story', 'series'].includes(f.scope))),
    refs: clone(p.refs.filter((r) => r.approved && selected.has(r.id))),
  })
  return create(n)
})
async function versions() {
  await flush()
  const r = await api('project/' + record.id)
  modal(
    'История проекта',
    ...r.versions.map((v) =>
      btn('Открыть v' + v.rev + ' · ' + new Date(v.saved).toLocaleString('ru'), async () => {
        const body = await api('version/' + record.id + '/' + v.rev)
        modal(
          'Версия ' + v.rev,
          el('pre', JSON.stringify(body, null, 2)),
          btn('Вернуть как новую версию', () => {
            snapshot()
            p = body
            idx = 0
            dialog = p.chats[0]
            change()
            draw()
            close()
          }),
        )
      }),
    ),
  )
}
on('versions', versions)
on('history', versions)
function reference(old, images = []) {
  const r = old
    ? clone(old)
    : {
        id: uid(),
        name: '',
        type: 'Персонаж',
        details: 'Рост и пропорции — \nОдежда — \nВнешность — \nХарактер — \nСтиль — \nЗапреты — ',
        images,
        version: 0,
      }
  const gallery = el('div')
  function render() {
    gallery.replaceChildren(
      ...r.images.map((hash, i) => {
        const a = el('article')
        a.append(
          img(hash),
          btn(i ? 'Сделать основным' : 'Основной', () => {
            r.images.splice(i, 1)
            r.images.unshift(hash)
            render()
          }),
          btn('Убрать', () => {
            r.images.splice(i, 1)
            render()
          }),
        )
        return a
      }),
    )
  }
  function save(approved) {
    if (!r.name.trim() || !r.images.length) throw Error('Нужны имя и изображение')
    snapshot()
    r.version++
    r.approved = approved
    if (old) p.refs[p.refs.indexOf(old)] = r
    else p.refs.push(r)
    if (!approved) selected.delete(r.id)
    close()
    change()
    refs()
  }
  render()
  modal(
    'Карточка эталона',
    field('Имя', r.name, (v) => (r.name = v)),
    select(
      ['Персонаж', 'Предмет', 'Транспорт', 'Локация', 'Оформление'].map((x) => [x, x]),
      r.type,
      (v) => (r.type = v),
    ),
    field('Описание и ограничения', r.details, (v) => (r.details = v), 'area'),
    gallery,
    picker('Добавить ракурс', (id) => {
      if (r.images.length >= 8) throw Error('До восьми ракурсов')
      r.images.push(id)
      render()
    }),
    btn('Черновик', () => save(false)),
    btn('Утвердить', () => save(true)),
  )
}
function refs() {
  $('library').replaceChildren(
    ...p.refs
      .filter((r) => r.name.toLowerCase().includes($('findRef').value.toLowerCase()))
      .map((r) => {
        const a = el('article')
        a.append(
          img(r.images[0]),
          el('h2', r.name + ' · v' + r.version),
          el('p', r.type + ' · ' + (r.approved ? 'Утверждено' : 'Черновик')),
          btn('Изменить', () => reference(r)),
        )
        if (r.approved)
          a.append(
            btn(selected.has(r.id) ? 'Исключить' : 'Прикрепить', () => {
              selected.has(r.id) ? selected.delete(r.id) : selected.add(r.id)
              refs()
            }),
          )
        return a
      }),
  )
  chosen()
}
function chosen() {
  $('chosen').replaceChildren(
    ...p.refs
      .filter((x) => selected.has(x.id))
      .map((r) =>
        btn(r.name + ' v' + r.version + ' ×', () => {
          selected.delete(r.id)
          refs()
        }),
      ),
    ...attached.map((id, i) => {
      const b = btn('×', () => {
        attached.splice(i, 1)
        chosen()
      })
      b.prepend(img(id))
      return b
    }),
  )
}
$('findRef').oninput = refs
on('newRef', () => reference())
on('borrow', () =>
  modal(
    'Открыть библиотеку',
    ...config.projects
      .filter((x) => x.id !== record.id)
      .map((x) =>
        btn(x.name, async () => {
          const data = await api('project/' + x.id)
          modal(
            'Копировать выбранный эталон',
            ...data.body.refs.map((r) =>
              btn(r.name + ' v' + r.version, () => {
                p.refs.push({ ...r, id: uid() })
                change()
                refs()
                close()
              }),
            ),
          )
        }),
      ),
  ),
)
function fact(text = '', source = 'Вручную', old) {
  const f = old
    ? clone(old)
    : {
        id: uid(),
        scope: 'series',
        from: p.number,
        active: true,
        secret: false,
        text,
        source,
        refs: [...selected],
      }
  modal(
    'Проверить факт',
    field('Формулировка', f.text, (v) => (f.text = v), 'area'),
    select(
      Object.entries({
        series: 'Мир серии',
        story: 'Сюжетная линия',
        issue: 'Выпуск',
        page: 'Страница',
      }),
      f.scope,
      (v) => (f.scope = v),
    ),
    field('Начиная с выпуска', f.from, (v) => (f.from = v), 'number'),
    field('Только для автора', f.secret, (v) => (f.secret = v), 'checkbox'),
    el('small', source),
    btn('Утвердить факт', () => {
      if (!f.text.trim()) throw Error('Нет текста')
      snapshot()
      f.at = new Date().toISOString()
      f.version = (old?.version ?? 0) + 1
      f.author = 'Owner'
      f.page = f.scope === 'page' ? current().id : undefined
      if (old) p.facts[p.facts.indexOf(old)] = f
      else p.facts.push(f)
      close()
      change()
      memory()
    }),
  )
}
function memory() {
  $('facts').replaceChildren(
    ...p.facts
      .filter((f) => f.text.toLowerCase().includes($('findFact').value.toLowerCase()))
      .map((f) => {
        const a = el('article', f.text)
        a.append(
          el('p', (f.secret ? 'Только для автора · ' : '') + 'С выпуска ' + f.from + ' · ' + f.source),
          el('small', 'Владелец · v' + (f.version || 1) + ' · ' + new Date(f.at).toLocaleString('ru')),
          btn('Править', () => fact('', f.source, f)),
          btn(f.active ? 'Отключить' : 'Включить', () => {
            snapshot()
            f.active = !f.active
            change()
            memory()
          }),
        )
        return a
      }),
  )
}
$('findFact').oninput = memory
on('fact', () => fact())
function chooseChat(c) {
  dialog = c
  close()
  chat()
  $('prompt').value = sessionStorage.getItem('draft' + record.id + ':' + c.id) || ''
  remember()
}
function addChat(scope) {
  const c = conversation(
    scope ? 'Страница ' + (idx + 1) : 'Новый диалог',
    scope ? current().id : undefined,
  )
  p.chats.push(c)
  change()
  chooseChat(c)
}
on('newChat', () =>
  modal(
    'Новый диалог',
    btn('Весь проект', () => addChat(false)),
    btn('К странице', () => addChat(true)),
  ),
)
on('dialogs', () => {
  const list = el('div')
  function find(q = '') {
    list.replaceChildren(
      ...[...p.chats]
        .sort((a, b) => Number(b.pinned) - Number(a.pinned))
        .filter((c) =>
          [c.name, ...c.messages.map((m) => m.text)].join(' ').toLowerCase().includes(q.toLowerCase()),
        )
        .map((c) => {
          const a = el('article')
          a.append(
            btn((c.pinned ? '★ ' : '') + (c.archived ? 'Архив · ' : '') + c.name, () => chooseChat(c)),
            btn(c.pinned ? 'Открепить' : 'Закрепить', () => {
              c.pinned = !c.pinned
              change()
              find(q)
            }),
            btn(c.archived ? 'Вернуть' : 'В архив', () => {
              c.archived = !c.archived
              change()
              find(q)
            }),
            btn('Привязать к выпуску', async () => {
              const copy = clone(c)
              copy.id = uid()
              delete copy.page
              modal(
                'Копировать выбранный диалог',
                ...config.projects
                  .filter((x) => x.scope === 'issue' && x.id !== record.id)
                  .map((x) =>
                    btn(x.name, async () => {
                      await load(x.id)
                      p.chats.push(copy)
                      change()
                      chooseChat(copy)
                    }),
                  ),
                btn('Новый выпуск по теме', () => create({ ...blank(), name: c.name, chats: [copy] })),
              )
            }),
          )
          return a
        }),
    )
  }
  find()
  modal(
    'Диалоги',
    field('Поиск', '', find),
    list,
    btn('Название и сводка', () =>
      modal(
        'Память диалога',
        field('Название', dialog.name, (v) => {
          dialog.name = v
          change()
          chat()
        }),
        field(
          'Проверенная сводка',
          dialog.summary,
          (v) => {
            dialog.summary = v
            change()
          },
          'area',
        ),
      ),
    ),
  )
})
function modelList() {
  const image = $('mode').value === 'image'
  const value = image ? prefs.imageModel : dialog.model || prefs.chatModel
  const items = new Set([value, ...(config.models?.[image ? 'image' : 'chat'] || [])].filter(Boolean))
  $('model').replaceChildren(new Option('Выбор модели', ''), ...[...items].map((n) => new Option(n, n)))
  $('model').value = value || ''
}
$('model').onchange = () => {
  if ($('mode').value === 'chat') {
    dialog.model = $('model').value
    change()
  } else {
    prefs.imageModel = $('model').value
    remember()
  }
}
$('mode').onchange = modelList
function chat() {
  $('assistant').textContent = prefs.name || 'Чебурашица'
  $('dialogName').textContent = dialog.name
  modelList()
  $('messages').replaceChildren(
    ...dialog.messages.map((m, i) => {
      const a = el('article', '', m.role)
      a.append(
        el('small', m.role === 'user' ? 'Саша' : m.model || 'Чебурашица'),
        el('p', m.text),
        ...m.images.map(img),
        btn('Копировать', () => navigator.clipboard.writeText(m.text)),
        btn('Запомнить', () => fact(m.text, record.id + '/' + dialog.id + '/' + m.id)),
        btn(m.excluded ? 'Вернуть в контекст' : 'Исключить', () => {
          m.excluded = !m.excluded
          change()
          chat()
        }),
      )
      if (m.role === 'user')
        a.append(
          btn('Новая ветка', () => {
            const c = {
              ...clone(dialog),
              id: uid(),
              name: dialog.name + ' · ветка',
              messages: clone(dialog.messages.slice(0, i)),
            }
            p.chats.push(c)
            change()
            chooseChat(c)
            $('prompt').value = m.text
            attached = [...m.images]
            chosen()
          }),
        )
      else
        a.append(
          btn('Повторить', () => propose('chat', 'Повтори ответ с учётом обсуждения')),
          btn('В проект', () =>
            modal(
              'Куда поместить вариант',
              ...Object.entries({
                plan: 'План',
                script: 'Сценарий',
                previous: 'Что было раньше',
                scene: 'Сценарий страницы',
                caption: 'Записать',
                memory: 'Запомнить',
                info: 'Это интересно',
              }).map(([k, label]) =>
                btn(label, () => {
                  snapshot()
                  if (k === 'scene') current().script = m.text.slice(0, 12000)
                  else if (['plan', 'script', 'previous'].includes(k)) {
                    p[k] = m.text.slice(0, 12000)
                    if (k === 'previous') p.confirmed = false
                    if (k === 'script') p.scriptApproved = false
                  } else
                    current().layers.push({
                      type: 'caption',
                      text: label + '\n' + m.text.slice(0, 1100),
                      x: 50,
                      y: 45,
                      w: 1080,
                      h: 400,
                      size: 32,
                      font: 'DejaVu Sans',
                      color: '#10244a',
                    })
                  change(true)
                  draw()
                  close()
                }),
              ),
            ),
          ),
        )
      return a
    }),
  )
  $('messages').scrollTop = $('messages').scrollHeight
}
async function attach(f) {
  if (!f) return
  if (/\.(txt|md)$/i.test(f.name)) {
    if (f.size > 8000) throw Error('До 8000 байт текста')
    $('prompt').value += await f.text()
  } else attached.push(await upload(f))
  chosen()
}
for (const id of ['attach', 'camera']) $(id).onchange = run((e) => attach(e.target.files[0]))
$('prompt').onpaste = (e) => {
  if (e.clipboardData.files.length) {
    e.preventDefault()
    attach(e.clipboardData.files[0]).catch(fail)
  }
}
$('prompt').oninput = () =>
  sessionStorage.setItem('draft' + record.id + ':' + dialog.id, $('prompt').value)
function task(kind) {
  return {
    kind,
    quality: prefs.quality || 'medium',
    size: prefs.size || '1536x1024',
    id: uid(),
    project: record.id,
    rev: record.rev,
    page: current().id,
    dialog: dialog.id,
    model: $('model').value || undefined,
    references: [...selected],
    folder: ['sync', 'restore'].includes(kind) ? config.folder : undefined,
  }
}
async function propose(kind, prompt, omit = [], previous) {
  await maskSave
  await flush()
  const t = previous || { ...task(kind), prompt }
  t.omit = omit
  const c = await api('context', t)
  t.signature = c.signature
  const context = el('pre', c.instructions + '\n' + c.prompt)
  const info = el(
    'small',
    'Версия ' +
      t.rev +
      ' · страница ' +
      (idx + 1) +
      ' · ' +
      (t.model || 'Модель не выбрана') +
      ' · ' +
      c.images.length +
      ' изображений · ' +
      c.prompt.length +
      ' знаков. Исключено сообщений ' +
      c.excluded.messages.length +
      ', изображений ' +
      c.excluded.images.length +
      ', фактов ' +
      c.excluded.facts.length +
      (c.excluded.summaries ? '. Сводки отключены.' : ''),
  )
  const remove = el('details')
  remove.append(
    el('summary', 'Отключить факты и сообщения'),
    ...p.facts
      .filter((f) => !f.secret && f.active)
      .map((f) => btn(f.text, () => propose(kind, prompt, [...omit, f.id], t))),
    ...dialog.messages
      .slice(-12)
      .map((m) => btn(m.text.slice(0, 70), () => propose(kind, prompt, [...omit, m.id], t))),
  )
  for (const f of p.facts.filter(
    (f) =>
      f.active &&
      !f.secret &&
      f.from <= p.number &&
      !omit.includes(f.id) &&
      (!f.page || f.page === t.page) &&
      f.refs.some((id) => t.references.includes(id)),
  )) {
    const row = el('article', 'Проверьте согласованность с фактом · ' + f.text)
    row.append(
      btn('Разовое исключение', () => propose(kind, prompt, [...omit, f.id], t)),
      btn('Изменить факт', () => fact('', f.source, f)),
    )
    remove.open = true
    remove.append(row)
  }
  const controls = el('div')
  if (kind === 'image') {
    controls.append(
      select(
        ['low', 'medium', 'high'].map((n) => [n, n]),
        t.quality || 'medium',
        (v) => {
          t.quality = v
          propose(kind, prompt, omit, t)
        },
      ),
      select(
        ['1024x1024', '1536x1024', '1024x1536'].map((n) => [n, n]),
        t.size || '1536x1024',
        (v) => {
          t.size = v
          propose(kind, prompt, omit, t)
        },
      ),
    )
    if (current().mask) controls.append(el('p', 'Выделенная область'), img(current().mask))
  }
  t.reserve = t.reserve || prefs.run || 0
  controls.append(
    el(
      'p',
      c.estimate === null
        ? 'Тариф не задан. Оцените запрос вручную.'
        : 'Оценка по тарифу $' + c.estimate,
    ),
    field('Резерв за запрос, USD', t.reserve, (v) => (t.reserve = v), 'number'),
    el('small', 'Задаётся вручную по тарифу выбранной модели. Не является балансом.'),
  )
  if (config.ai && t.model)
    controls.append(
      btn(kind === 'chat' ? 'Отправить' : 'Создать вариант', async (e) => {
        e.target.disabled = true
        try {
          await api('jobs', t)
          close()
          await poll()
        } finally {
          e.target.disabled = false
        }
      }),
    )
  else
    controls.append(
      el('p', 'Включите OpenAI в настройках и выберите модель. Сообщение сохранено локально в проекте.'),
    )
  modal(
    'Что увидит модель',
    info,
    context,
    ...c.references.map((r) => el('p', r.name + ' v' + r.version)),
    ...c.images.map(img),
    remove,
    controls,
  )
}
on('send', async () => {
  const text = $('prompt').value.trim(),
    kind = $('mode').value
  if (!text && !attached.length) throw Error('Введите сообщение')
  for (const r of p.refs.filter((r) => r.approved && text.includes('@' + r.name))) {
    if (p.refs.filter((x) => x.name === r.name && x.approved).length > 1 && !selected.has(r.id)) {
      if (!p.refs.some((x) => x.name === r.name && selected.has(x.id)))
        throw Error('Выберите один из одноимённых эталонов')
    } else selected.add(r.id)
  }
  const scene = (current().script + ' ' + text).toLowerCase()
  for (const r of p.refs.filter(
    (r) => r.approved && !selected.has(r.id) && scene.includes(r.name.toLowerCase()),
  )) {
    const matches = p.refs.filter((x) => x.approved && x.name.toLowerCase() === r.name.toLowerCase())
    if (matches.some((x) => selected.has(x.id))) continue
    if (matches.length > 1) throw Error('Уточните эталон «' + r.name + '» на вкладке «Эталоны»')
    if (confirm('Прикрепить участника сцены «' + r.name + '» v' + r.version + '?')) selected.add(r.id)
  }
  const number = text.match(/страниц[аеу]\s*(\d+)/iu)?.[1]
  if (number && +number !== idx + 1) {
    go(+number - 1)
    return note('Проверьте выбранную страницу и маску, затем повторите команду')
  }
  if (kind === 'image' && /только|област|исправ/iu.test(text) && !current().mask)
    return note('Выделите область кистью или прямоугольником')
  dialog.messages.push({ role: 'user', text, images: attached, id: uid() })
  attached = []
  $('prompt').value = ''
  sessionStorage.removeItem('draft' + record.id + ':' + dialog.id)
  change()
  chat()
  chosen()
  await propose(kind, kind === 'image' ? text : '')
})
let lastJobs = ''
async function poll() {
  if (!record) return
  const id = record.id
  const data = await api('jobs/' + id)
  if (record.id !== id) return
  const signature = JSON.stringify(data)
  if (signature === lastJobs) return
  lastJobs = signature
  const alert = data.find(
    (j) =>
      ['failed', 'unknown', 'held'].includes(j.status) &&
      !jobs.some((old) => old.id === j.id && old.status === j.status),
  )
  if (alert)
    note(
      (alert.error ||
        (alert.status === 'unknown'
          ? 'Результат неизвестен. Проверьте списание.'
          : 'Очередь приостановлена.')) + ' Подробнее во вкладке «Выпуск» → «Задания».',
    )
  jobs = data
  thumbs()
  for (const j of [...jobs].reverse()) {
    const c = p.chats.find((x) => x.id === j.dialog)
    if (
      !c ||
      j.status !== 'done' ||
      !['chat', 'image'].includes(j.kind) ||
      c.messages.some((m) => m.id === j.id)
    )
      continue
    c.messages.push({
      role: 'assistant',
      id: j.id,
      model: j.result.model,
      text: j.result.text || 'Вариант рисунка · v' + j.rev,
      images: j.result.image ? [j.result.image] : [],
    })
    change()
    if (c === dialog) chat()
  }
  drawJobs()
}
function drawJobs() {
  const states = {
    queued: 'В очереди',
    held: 'Пауза · проверьте сетевые подключения',
    running: 'В работе',
    unknown: 'Проверьте статус у провайдера',
    failed: 'Ошибка',
    cancelled: 'Остановлено',
    done: 'Готово',
  }
  const latest = jobs.find((j) => j.review)
  $('reviewStatus').replaceChildren()
  if (latest) {
    $('reviewStatus').append(
      el('p', 'Проверка v' + latest.rev + ' · ' + states[latest.status] + ' ' + (latest.error || '')),
    )
    if (latest.result?.review) $('reviewStatus').append(btn('Открыть отчёт', () => openReview(latest)))
  }
  $('pending').replaceChildren()
  $('jobs').replaceChildren(
    ...jobs.map((j) => {
      const a = el(
        'article',
        (j.review
          ? 'Проверка сценария'
          : {
              chat: 'Ответ',
              build: 'Сборка',
              image: 'Рисунок',
              sync: 'Копия',
              restore: 'Восстановление',
            }[j.kind]) +
          ' v' +
          j.rev +
          ' · ' +
          states[j.status],
      )
      a.append(el('p', new Date(j.updated).toLocaleString('ru') + ' ' + (j.error || '')))
      if (j.result?.review) a.append(btn('Открыть отчёт', () => openReview(j)))
      if (j.result?.calculated != null)
        a.append(
          el(
            'p',
            (j.review ? 'Выпуск' : 'Страница ' + (p.pages.findIndex((page) => page.id === j.page) + 1)) +
              ' · по usage $' +
              j.result.calculated,
          ),
        )
      if (+j.reserved)
        a.append(el('small', 'Резерв $' + j.reserved + ' · ' + JSON.stringify(j.result?.usage || {})))
      if (['queued', 'running', 'held'].includes(j.status)) {
        const stop = () => api('stop/' + j.id, {}).then(poll)
        a.append(btn('Стоп', stop))
        if (j.dialog === dialog.id)
          $('pending').append(el('p', j.result?.text || states[j.status]), btn('Стоп', stop))
      }
      if (j.result?.png) {
        const link = (hash, title, name) => {
          const l = el('a', title)
          l.href = file(hash)
          l.download = name
          return l
        }
        if (!j.result.fileId) a.append(el('p', 'Архивная копия. Для публикации соберите выпуск заново.'))
        else
          a.append(
            btn('Читать выпуск', () =>
              window.open(base + '/comics/' + j.result.fileId, '_blank', 'noopener'),
            ),
          )
        for (const type of ['zip', 'pdf', 'mp4'])
          a.append(link(j.result[type], type.toUpperCase(), 'book.' + type))
        a.append(
          btn('PNG', () =>
            modal(
              'Страницы',
              ...j.result.png.map((hash, i) => link(hash, 'Страница ' + (i + 1), i + 1 + '.png')),
            ),
          ),
        )
        if (j.result.fileId)
          a.append(
            btn('Опубликовать v' + j.rev, async () => {
              await flush()
              if (record.rev !== j.rev) throw Error('Соберите текущую версию')
              if (!confirm('Опубликовать эту проверенную версию? Прежний выпуск будет заменён.')) return
              const r = await api('publish', { job: j.id, revision: j.rev, confirm: true })
              record.material = r.id
              issue()
              note('Опубликовано. Управление доступно в редакции.')
            }),
          )
      }
      if (j.result?.project)
        a.append(
          btn('Открыть восстановленный проект', async () => {
            await list()
            await load(j.result.project)
          }),
        )
      if (j.result?.image) {
        const compare = () => {
          const page = p.pages.find((x) => x.id === j.page)
          if (!page) return note('Страница была убрана')
          modal(
            'До / После',
            el('p', 'Основа v' + j.rev + ' · текущая v' + record.rev),
            ...(page.art ? [img(page.art)] : []),
            img(j.result.image),
            btn('Принять', () => {
              if (!confirm('Заменить рисунок на выбранной странице?')) return
              snapshot()
              page.art = j.result.image
              page.sources = j.result.sources
              page.model = j.result.model
              page.approved = false
              page.mask = ''
              change()
              go(p.pages.indexOf(page))
              close()
            }),
            btn('Отклонить', () => {
              const m = dialog.messages.find((m) => m.id === j.id)
              if (m) {
                m.excluded = true
                change()
              }
              close()
            }),
            btn('Доработать', () => {
              attached = [j.result.image]
              chosen()
              close()
              show('chat')
              $('mode').value = 'image'
              modelList()
            }),
          )
        }
        a.append(btn('Сравнить', compare))
        if (j.dialog === dialog.id)
          $('pending').append(btn('Вариант v' + j.rev + ' · сравнить', compare))
      }
      return a
    }),
  )
}
on('build', async () => {
  await maskSave
  await flush()
  await api('jobs', { ...task('build'), id: uid() })
  await poll()
})
on('settings', async () => {
  const data = clone(prefs),
    expenses = await api('expenses/' + record.id)
  const fields = el('div')
  for (const [k, name] of Object.entries({
    name: 'Имя помощницы',
    instructions: 'Инструкции владельца',
    style: 'Правила стиля',
  })) {
    fields.append(
      field(
        name,
        data[k] ??
          ({
            name: 'Чебурашица',
            instructions: 'Обращайся ко мне Саша. Пиши по-русски от женского лица.',
          }[k] ||
            ''),
        (v) => (data[k] = v),
        ['instructions', 'style'].includes(k) ? 'area' : 'text',
      ),
    )
  }
  const integration = el('a', 'Искусственный интеллект → OpenAI')
  integration.href = root + '/openai'
  const width = field(
    'Ширина чата',
    350,
    (v) => document.body.style.setProperty('--chat', Math.min(600, Math.max(300, v)) + 'px'),
    'range',
  )
  Object.assign(width.querySelector('input'), { min: 300, max: 600, value: 350 })
  modal(
    'Настройки студии',
    el('p', 'Резервы · выпуск $' + expenses.issue + ' · месяц $' + expenses.month),
    el(
      'p',
      'Расчёт по известному usage · выпуск $' +
        (expenses.billed_issue ?? '—') +
        ' · месяц $' +
        (expenses.billed_month ?? '—'),
    ),
    fields,
    integration,
    btn('Обновить модели', async () => {
      config.models = await api('models')
      modelList()
      fields.append(
        el(
          'p',
          'Диалог · ' + config.models.chat.join(', ') + '\nРисунки · ' + config.models.image.join(', '),
        ),
      )
    }),
    width,
    btn('Свернуть / развернуть панели', () => {
      document.querySelector('main').classList.toggle('compact')
      close()
    }),
    btn('Сохранить', async () => {
      prefs = await api('prefs', data)
      chat()
      close()
    }),
  )
})
on('connect', async () => {
  location.assign((await api('connect', {})).url)
})
on('disconnect', async () => {
  if (confirm('Отключить Google Диск?')) {
    await api('disconnect', {})
    location.reload()
  }
})
on('folder', async () => {
  const folders = await api('drive', { list: true })
  async function apply(data) {
    const result = await api('drive', data)
    config.folder = result.folder
    $('driveNote').textContent = 'Выбрана закрытая папка'
    close()
  }
  modal(
    'Закрытые папки приложения',
    el('p', ['Байт знаний', 'Комиксы', p.subject, p.grade + ' класс', p.series, p.name].join(' / ')),
    btn('Создать папку', () => {
      const name = prompt('Имя закрытой папки', 'Байт знаний · Комиксы')
      if (name) return apply({ create: name })
    }),
    ...folders.map((f) => btn(f.name, () => apply({ select: f.id }))),
  )
})
on('fromDrive', async () => {
  const files = await api('drive', {})
  modal(
    'Изображения в выбранной папке',
    ...files
      .filter((f) => /^image\/(png|jpeg|webp)$/.test(f.mimeType))
      .map((f) => btn(f.name, async () => reference(null, [(await api('drive', { image: f.id })).sha]))),
  )
})
on('sync', async () => {
  if (!config.folder) throw Error('Выберите папку')
  record.sync = (await api('sync/' + record.id, !record.sync)).sync
  issue()
  if (record.sync) $('copy').click()
})
on('copy', async () => {
  if (!config.folder) throw Error('Выберите папку')
  await flush()
  await api('jobs', task('sync'))
  await poll()
})
on('restore', async () => {
  if (!config.folder) throw Error('Выберите папку')
  const files = await api('drive', {})
  modal(
    'Восстановить отдельной копией',
    ...files
      .filter((f) => /^byte-.*\.json$/.test(f.name))
      .map((f) =>
        btn(f.name, async () => {
          await flush()
          await api('jobs', { ...task('restore'), manifest: f.id })
          close()
          await poll()
        }),
      ),
  )
})
window.addEventListener('keydown', (e) => {
  if (e.target.matches('input,textarea,select') || $('modal').open) return
  if (e.key === 'ArrowRight') go(idx + 1)
  if (e.key === 'ArrowLeft') go(idx - 1)
  if (e.ctrlKey && e.key === 'z') $('undo').click()
})
async function init() {
  const hash = location.hash
  if (hash.startsWith('#oauth=')) {
    historyReplace()
    const params = new URLSearchParams(decodeURIComponent(hash.slice(7)))
    try {
      await api('exchange', { code: params.get('code'), state: params.get('state') })
    } catch (e) {
      fail(e)
    }
  }
  await list()
  if (hash.startsWith('#ktp=')) {
    historyReplace()
    const params = new URLSearchParams(hash.slice(1))
    const topic = params.get('ktp'),
      subject = params.get('subject'),
      grade = Number(params.get('grade')),
      lesson = Number(params.get('lesson'))
    if (
      !topic ||
      !config.subjects.some((s) => s.id === subject) ||
      !config.grades.some((g) => g.id === grade) ||
      !Number.isInteger(lesson) ||
      lesson < 1 ||
      lesson > 9999
    )
      throw Error('Проверьте данные КТП')
    if (confirm('Создать черновик комикса к уроку №' + lesson + ' «' + topic + '»?')) {
      await create({ ...blank(), name: topic.slice(0, 200), topic, subject, grade, lesson })
    } else return location.replace('/cabinet')
  } else if (hash === '#chat') {
    const general = config.projects.find((x) => x.scope === 'general')
    if (general) await load(general.id)
    else await create(blank('general'))
    show('chat')
  } else if (config.projects.length)
    await load(config.projects.find((x) => x.id === prefs.project)?.id || config.projects[0].id)
  else await create(blank())
  setInterval(() => {
    if (navigator.onLine && !document.hidden) poll().catch(fail)
  }, 1400)
}
function historyReplace() {
  window.history.replaceState(null, '', root)
}
init().catch(fail)

on('pause', async () => {
  const active = jobs.filter(
    (j) => j.kind === 'image' && ['running', 'held', 'queued'].includes(j.status),
  )
  if (!active.length) return note('Нет активных заданий')
  if (!confirm('Остановить рисунки? Уже отправленные запросы могут быть оплачены.')) return
  await Promise.all(active.map((j) => api('stop/' + j.id, {})))
  await poll()
})
on('batch', async () => {
  await maskSave
  await flush()
  if (!config.ai || !prefs.imageModel) throw Error('Настройте ключ и модель рисунков')
  if (!p.scriptApproved || !p.script.trim()) throw Error('Утвердите сценарий выпуска')
  if (dialog.page) throw Error('Выберите диалог выпуска')
  let start = 1,
    end = p.pages.length,
    mode = 'missing',
    reserve = prefs.run,
    quality = prefs.quality || 'medium',
    size = prefs.size || '1536x1024'
  modal(
    'Рисунки по сценарию',
    el('p', prefs.imageModel + ' · выбрано эталонов ' + selected.size),
    field('С первой страницы', start, (v) => (start = v), 'number'),
    field('По страницу', end, (v) => (end = v), 'number'),
    select(
      [
        ['missing', 'Продолжить с пропущенных'],
        ['failed', 'Только ошибки'],
        ['all', 'Весь диапазон заново'],
      ],
      mode,
      (v) => (mode = v),
    ),
    select(
      ['low', 'medium', 'high'].map((n) => [n, n]),
      quality,
      (v) => (quality = v),
    ),
    select(
      ['1024x1024', '1536x1024', '1024x1536'].map((n) => [n, n]),
      size,
      (v) => (size = v),
    ),
    field('Резерв на одну страницу, USD', reserve, (v) => (reserve = v), 'number'),
    btn('Проверить запросы', async (e) => {
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 1 ||
        start > end ||
        end > p.pages.length ||
        !(reserve > 0)
      )
        return modal('Укажите диапазон и положительный резерв')
      e.target.disabled = true
      const tasks = [],
        details = []
      const baseTask = task('image')
      for (let i = start - 1; i < end; i++) {
        const page = p.pages[i],
          last = jobs.find((j) => j.kind === 'image' && j.page === page.id)
        if (
          ['running', 'held', 'queued', 'unknown'].includes(last?.status) ||
          (mode === 'failed' && last?.status !== 'failed') ||
          (mode === 'missing' && (page.art || last?.status === 'done'))
        )
          continue
        const t = {
          ...baseTask,
          id: uid(),
          page: page.id,
          prompt: 'Создай рисунок для страницы ' + (i + 1) + ' по утверждённому сценарию.',
          model: prefs.imageModel,
          reserve,
          quality,
          size,
        }
        const c = await api('context', t)
        if (c.estimate !== null && c.estimate > reserve)
          return modal('Оценка выше резерва для страницы ' + (i + 1))
        tasks.push({ ...t, signature: c.signature })
        const d = el('details')
        d.append(
          el('summary', 'Страница ' + (i + 1) + ' · оценка $' + (c.estimate ?? '—')),
          el('pre', c.instructions + '\n' + c.prompt),
          ...c.images.map(img),
          ...(c.mask ? [img(c.mask)] : []),
        )
        details.push(d)
      }
      if (!tasks.length) return modal('Нет подходящих страниц')
      modal(
        'Что увидит модель',
        el(
          'p',
          tasks.length +
            ' запросов · ' +
            quality +
            ' · ' +
            size +
            ' · общий резерв $' +
            (reserve * tasks.length).toFixed(4),
        ),
        ...details,
        btn('Подтвердить запуск', async (e) => {
          e.target.disabled = true
          await api('batch', tasks)
          close()
          await poll()
        }),
      )
    }),
  )
})

on('review', async (e) => {
  if (p.scope !== 'issue') throw Error('Сначала откройте выпуск')
  e.target.disabled = true
  try {
    await maskSave
    await flush()
    await previewReview({
      id: uid(),
      kind: 'chat',
      review: true,
      project: record.id,
      rev: record.rev,
      model: dialog.model || prefs.chatModel || undefined,
      omit: [],
    })
  } finally {
    e.target.disabled = false
  }
})
async function previewReview(t) {
  const c = await api('context', t)
  const filter = el('details')
  filter.append(el('summary', 'Убрать факты или эталоны из этой проверки'))
  const skip = new Set(t.omit)
  for (const entry of [
    ...p.facts.filter((f) => f.active && !f.secret && f.from <= p.number),
    ...p.refs.filter((r) => r.approved),
  ]) {
    filter.append(
      field(
        entry.name || entry.text,
        !skip.has(entry.id),
        (v) => (v ? skip.delete(entry.id) : skip.add(entry.id)),
        'checkbox',
      ),
    )
  }
  const controls = el('div')
  const refresh = async () => previewReview({ ...t, omit: [...skip] })
  filter.onchange = () => {
    controls.hidden = true
  }
  filter.append(btn('Обновить предпросмотр', refresh))
  const preview = el('details')
  preview.append(
    el('summary', 'Что увидит модель · ' + c.prompt.length + ' знаков'),
    el('pre', c.instructions + '\n' + c.prompt),
  )
  const info = el(
    'p',
    'Выпуск ' +
      p.number +
      ' · v' +
      t.rev +
      ' · ' +
      (t.model || 'Модель чата не выбрана') +
      ' · ' +
      (c.estimate === null ? 'Тариф не задан' : 'Оценка $' + c.estimate),
  )
  t.reserve ??= prefs.run || 0
  if (config.ai && t.model) {
    controls.append(
      field('Резерв проверки, USD', t.reserve, (v) => (t.reserve = v), 'number'),
      btn('Подтвердить платную проверку', async (e) => {
        if (!t.reserve || t.reserve < c.estimate) throw Error('Проверьте резерв')
        if (record.id !== t.project || dirty || record.rev !== t.rev)
          throw Error('Выпуск изменился. Откройте проверку заново')
        e.target.disabled = true
        try {
          await api('jobs', { ...t, signature: c.signature })
          close()
          await poll()
        } finally {
          e.target.disabled = false
        }
      }),
    )
  } else controls.append(el('p', 'Включите OpenAI, выберите модель чата и задайте лимиты в настройках.'))
  modal(
    'Проверить сценарий',
    info,
    el(
      'p',
      'Один текстовый запрос. Чаты и рисунки не отправляются. Результат появится на вкладке «Выпуск».',
    ),
    ...(c.excluded.summaries
      ? [el('small', 'Сводка не включена. Проверьте её утверждение и исключённые факты.')]
      : []),
    filter,
    preview,
    controls,
  )
}
async function openReview(job) {
  await flush()
  const report = job.result.review
  const stale = job.rev !== record.rev
  const list = el('div')
  if (stale) list.append(el('p', 'Выпуск изменился. Для правок запустите новую проверку.'))
  if (report.error) list.append(el('p', report.error))
  else if (report.unverified)
    list.append(
      el(
        'p',
        'Не удалось подтвердить ссылки и цитаты у ' +
          report.unverified +
          ' замечаний. Они скрыты. Проверьте сценарий вручную.',
      ),
    )
  else if (!report.findings.length)
    list.append(el('p', 'Модель не нашла противоречий в переданном тексте.'))
  report.findings.forEach((f, i) => {
    const row = el('article')
    row.append(
      el('h2', f.label),
      el('p', '«' + f.quote + '»'),
      el('strong', f.against),
      el('p', '«' + f.evidence + '»'),
      el('p', f.reason),
      el('p', 'Возможная правка · ' + f.replacement),
      el('p', 'Связующая сцена · ' + f.bridge),
    )
    const decide = async (decision) => {
      await api('review/' + job.id, { index: i, decision })
      f.decision = decision
      await openReview(job)
    }
    if (['keep', 'exception'].includes(f.decision)) {
      row.append(
        el(
          'p',
          f.decision === 'keep' ? 'Оставлено без изменений' : 'Исключение только для этой проверки',
        ),
        btn('Вернуть замечание', () => decide('open')),
      )
    } else if (!stale) {
      const page = f.page ? p.pages[f.page - 1] : undefined
      if (page)
        row.append(
          btn('Открыть страницу', () => {
            close()
            go(f.page - 1)
          }),
        )
      row.append(
        btn('Исправить текст', () => editFinding(job, f, false)),
        btn('Добавить сцену', () => editFinding(job, f, true)),
      )
      const source = p.facts.find((x) => x.id === f.fact)
      if (source) row.append(btn('Изменить факт', () => fact('', source.source, source)))
      row.append(
        btn('Разовое исключение', () => decide('exception')),
        btn('Оставить как есть', () => decide('keep')),
      )
    }
    list.append(row)
  })
  modal(
    'Проверка сценария · v' + job.rev,
    el(
      'small',
      job.result.model + ' · Решения принимаете вы. После изменения текста повторите проверку.',
    ),
    list,
  )
}
function editFinding(job, f, bridge) {
  const page = f.page ? p.pages[f.page - 1] : undefined
  const target = f.kind === 'layer' ? page.layers[f.layer - 1] : page || p
  const key = f.kind === 'layer' ? 'text' : f.kind === 'plan' ? 'plan' : 'script'
  const original = target[key]
  const at = original.indexOf(f.quote)
  const unique = at >= 0 && at === original.lastIndexOf(f.quote)
  let value = unique
    ? original.replace(f.quote, () => (bridge ? f.bridge + '\n' + f.quote : f.replacement))
    : original
  const area = field('Новая редакция', value, (v) => (value = v), 'area')
  area.querySelector('textarea').rows = 9
  modal(
    f.label + ' · v' + job.rev,
    el('pre', original),
    el('p', bridge ? f.bridge : f.replacement),
    ...(!unique ? [el('p', 'Цитата неоднозначна. Внесите правку вручную.')] : []),
    area,
    btn('Применить как новую версию', async () => {
      if (record.rev !== job.rev || dirty || target[key] !== original) throw Error('Сценарий изменился')
      if (!value.trim() || value === original || value.length > (key === 'text' ? 1200 : 12000))
        throw Error('Проверьте изменения и длину текста')
      snapshot()
      target[key] = value
      if (page) page.approved = false
      p.scriptApproved = false
      change()
      close()
      draw()
      await flush()
    }),
    btn('Назад к отчёту', () => openReview(job)),
  )
}
