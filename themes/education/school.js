'use strict'
const $ = (id) => document.getElementById(id)
let csrf = document.querySelector('[name=csrf]').content
const message = (text) => ($('message').textContent = text)
const values = (form) => Object.fromEntries(new FormData(form))
const element = (tag, text) => {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}
function button(text, run) {
  const b = element('button', text)
  b.type = 'button'
  b.onclick = run
  return b
}
let saving = false
async function post(path, data, raw = false) {
  if (saving) throw Error('Дождитесь сохранения')
  saving = true
  message('Обработка…')
  try {
    const r = await fetch(path, {
      method: 'POST',
      headers: {
        'x-csrf-token': csrf,
        'content-type':
          raw === 'pdf' ? 'application/pdf' : raw ? 'application/octet-stream' : 'application/json',
      },
      body: raw ? data : JSON.stringify(data),
    })
    if (r.status === 503) throw Error('Сервис временно недоступен')
    const result = await r.json()
    if (!r.ok) throw Error(result.error)
    message('Готово')
    return result
  } finally {
    saving = false
  }
}
window.addEventListener('unhandledrejection', (e) =>
  message(
    e.reason instanceof TypeError
      ? 'Не удалось завершить запрос. Проверьте соединение и повторите.'
      : e.reason.message,
  ),
)
window.addEventListener('offline', () => message('Нет связи. Изменения не отправлены'))
window.addEventListener('online', () => message('Соединение восстановлено. Повторите сохранение'))
function submit(form, fn) {
  if (form)
    form.onsubmit = async (e) => {
      e.preventDefault()
      await fn(values(form), e.submitter)
    }
}
submit($('login'), async (data) => {
  await post('/login', data)
  location.assign('/cabinet')
})
submit($('password'), async (data) => {
  await post('/cabinet/password', data)
  location.assign('/login')
})
if ($('logout'))
  $('logout').onclick = async () => {
    await post('/cabinet/logout', {})
    for (const k of Object.keys(localStorage)) if (k.startsWith('byte-test:')) localStorage.removeItem(k)
    location.assign('/login')
  }
for (const f of document.querySelectorAll('[data-op]'))
  submit(f, async (data, b) => {
    const op = f.dataset.op
    for (const key of ['archived', 'active', 'suspended', 'closed', 'remove'])
      if (f.elements.namedItem(key)) data[key] = !!data[key]
    if (op === 'workload') data.editors = new FormData(f).getAll('editors')
    if (
      ['graduate', 'workload', 'classEdit', 'periodEdit'].includes(op) &&
      !confirm('Подтвердите изменения. Состав и права вступят в силу сразу.')
    )
      return
    if (op === 'year') {
      data.promote = !!data.promote
      if (data.promote && !data.source) return message('Выберите исходный год для перевода')
    }
    if (op === 'state') data.state = b.value
    if (op === 'period') data.closed = !!data.closed
    if (['enrol', 'members'].includes(op)) {
      data.students = new FormData(f).getAll('students')
      data.remove = !!data.remove
      if (!confirm('Подтвердите изменение состава. Доступ к урокам обновится сразу.')) return
    }
    await post('/cabinet/structure', { ...data, op })
    location.reload()
  })
const favorites = (ids, remove = false) => post('/cabinet/favorites', { ids, remove })
for (const b of document.querySelectorAll('[data-star]')) b.onclick = () => favorites([b.dataset.star])
for (const b of document.querySelectorAll('[data-remove]'))
  b.onclick = async () => {
    await favorites([b.dataset.remove], true)
    location.reload()
  }
if ($('transfer'))
  $('transfer').onclick = async () => {
    const ids = JSON.parse(localStorage.getItem('byte-znaniy:favorites:1') || '[]')
    if (!ids.length) return message('В браузере нет закладок')
    if (confirm('Скопировать доступные закладки в аккаунт? Локальные записи сохранятся.')) {
      await favorites(ids)
      location.reload()
    }
  }
if ($('filter'))
  $('filter').oninput = (e) => {
    for (const card of $('lessons').children)
      card.hidden = !card.textContent.toLowerCase().includes(e.target.value.toLowerCase())
  }
if ($('plan')) {
  const p = $('plan').dataset,
    load = Number(p.load),
    rev = Number(p.rev),
    rows = JSON.parse(p.rows),
    links = JSON.parse(p.links)
  const plan = (data) => post('/cabinet/plan', { load, rev, ...data })
  const refresh = async (data) => {
    await plan(data)
    location.reload()
  }
  submit($('printPlan'), async (data, b) => {
    const loads = [load, ...new FormData($('printPlan')).getAll('extra')]
    if (loads.length > 4) return message('Выберите до четырёх классов')
    message('Подготовка документа…')
    const r = await fetch('/cabinet/print', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify({
        ...data,
        dates: !!data.dates,
        landscape: !!data.landscape,
        loads,
        format: b.value,
      }),
    })
    if (!r.ok) return message((await r.json()).error)
    if (b.value === 'pdf') {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(await r.blob())
      a.download = 'КТП.pdf'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 60000)
    } else {
      $('printFrame')?.remove()
      const frame = document.createElement('iframe')
      frame.id = 'printFrame'
      frame.style.cssText = 'position:fixed;left:-200vw;width:100vw;height:100vh'
      frame.onload = () => frame.contentWindow.print()
      frame.srcdoc = await r.text()
      document.body.append(frame)
    }
    message('Документ готов')
  })
  if ($('undoImport'))
    $('undoImport').onclick = () =>
      confirm('Вернуть все классы этой партии к состоянию до импорта?') && refresh({ op: 'undoImport' })
  if ($('archive'))
    $('archive').onclick = () =>
      refresh({ op: 'archive', archived: $('archive').dataset.state === 'true' })
  for (const b of document.querySelectorAll('[data-restore]'))
    b.onclick = () =>
      confirm('Вернуть выбранную версию, включая доступ учеников?') &&
      refresh({ op: 'restore', revision: b.dataset.restore })
  for (const b of document.querySelectorAll('[data-unslot]'))
    b.onclick = () =>
      confirm('Удалить занятие из недельного расписания вместе с его переносами и отменами?') &&
      refresh({ op: 'unslot', slot: b.dataset.unslot })
  for (const b of document.querySelectorAll('[data-clear]'))
    b.onclick = () => confirm('Очистить план и закрыть уроки?') && refresh({ op: 'save', rows: [] })
  for (const f of document.querySelectorAll('[data-plan]'))
    submit(f, (data) => refresh({ op: f.dataset.plan, ...data }))
  function preview(groups, apply) {
    const box = $('previewRows')
    box.replaceChildren()
    for (const g of groups) {
      box.append(element('h3', g.label))
      if (g.changes) {
        box.append(element('p', 'Новых уроков · ' + g.rows.length))
        for (const [i, text] of g.changes.entries()) {
          const label = element('label', 'Заменить · ' + text)
          const input = element('input', '')
          input.type = 'checkbox'
          input.dataset.replace = g.load
          input.value = g.candidates[i]
          label.prepend(input)
          box.append(label)
        }
      }
      for (const x of g.rows)
        box.append(
          element(
            'p',
            [x.number, x.section, x.title, x.hours + ' ч', x.date, x.actual, x.homework, x.type, x.note]
              .filter(Boolean)
              .join(' · '),
          ),
        )
    }
    if (groups.some((g) => g.changes && !g.changes.length && !g.rows.length)) {
      box.append(element('p', 'Для подтверждения в каждом выбранном классе нужны новые номера уроков.'))
      box.scrollIntoView()
      return
    }
    box.append(
      button('Подтвердить изменения', apply),
      button('Отмена', () => box.replaceChildren()),
    )
    box.scrollIntoView()
  }
  submit($('calendar'), async (data) => {
    const result = await plan({ op: 'calendar', ...data })
    preview(
      [
        {
          ...result,
          label: 'Расчёт · не хватает ' + result.missing + ' ч · свободно ' + result.extra + ' ч',
        },
      ],
      () => refresh({ op: 'save', rows: result.rows }),
    )
  })
  const form = $('lesson')
  if (form) {
    const draft = 'ktp-' + csrf + '-' + load + '-' + rev
    let editing,
      attached = []
    const field = (k) => form.elements.namedItem(k)
    function render() {
      $('attached').replaceChildren(
        ...attached.map((id) =>
          button((links.find((m) => m.id === id)?.title || id) + ' ×', () => {
            attached = attached.filter((x) => x !== id)
            render()
            store()
          }),
        ),
      )
    }
    const documents = JSON.parse($('privateFiles').dataset.items)
    function renderFiles(ids) {
      $('privateFiles').replaceChildren()
      for (const doc of documents) {
        const row = element('div', '')
        row.className = 'actions'
        const label = element('label', doc.label)
        const box = document.createElement('input')
        box.type = 'checkbox'
        box.name = 'files'
        box.value = doc.id
        box.checked = ids.includes(doc.id)
        label.prepend(box)
        const link = element('a', 'Скачать')
        link.href = '/cabinet/attachment/' + doc.id
        row.append(
          label,
          link,
          button('Удалить из плана', async () => {
            if (!confirm('Удалить PDF без восстановления из всех уроков и версий?')) return
            await post('/cabinet/revoke-file', { key: doc.id, load })
            documents.splice(documents.indexOf(doc), 1)
            row.remove()
            store()
          }),
        )
        $('privateFiles').append(row)
      }
    }
    renderFiles([])
    $('privateUpload').onchange = async (e) => {
      const file = e.target.files[0]
      if (!file) return
      if (file.size > 10485760) return message('Файл больше 10 МБ')
      const doc = await post(
        '/cabinet/attachment?' + new URLSearchParams({ load, label: file.name.slice(0, 150) }),
        file,
        'pdf',
      )
      documents.push(doc)
      renderFiles([...new FormData(form).getAll('files'), doc.id])
      e.target.value = ''
      store()
    }
    const data = () => ({
      ...values(form),
      open: field('open').checked,
      fixed: field('fixed').checked,
      materials: attached,
      files: new FormData(form).getAll('files'),
    })
    function store() {
      try {
        sessionStorage.setItem(draft, JSON.stringify({ editing, row: data() }))
        message('Черновик в этой вкладке · на сервер не отправлен')
      } catch {
        message('Не удалось сохранить черновик в браузере')
      }
    }
    form.oninput = (e) => {
      if (e.target.name === 'date') field('fixed').checked = !!e.target.value
      store()
    }
    function edit(row, number) {
      form.reset()
      editing = number
      for (const [k, v] of Object.entries(row)) {
        const input = field(k)
        if (input && k !== 'files') {
          if (input.type === 'checkbox') input.checked = v
          else input.value = v
        }
      }
      renderFiles(row.files || [])
      attached = [...(row.materials || [])]
      render()
      $('delete').hidden = !editing
      $('query').value = row.title || ''
      $('results').replaceChildren()
      $('editor').open = true
      form.scrollIntoView()
    }
    for (const b of document.querySelectorAll('[data-edit]'))
      b.onclick = () => {
        const x = rows.find((x) => x.number === Number(b.dataset.edit))
        edit(x, x.number)
      }
    $('newLesson').onclick = () => {
      sessionStorage.removeItem(draft)
      edit({})
    }
    $('search').onclick = async () => {
      if (!field('number').value) return message('Укажите номер урока')
      const r = await fetch(
        '/cabinet/search?' +
          new URLSearchParams({
            load,
            number: field('number').value,
            q: $('query').value || field('title').value,
          }),
      )
      if (!r.ok) return message('Не удалось найти материалы')
      const hits = await r.json()
      $('results').replaceChildren(
        ...hits.map((m) =>
          button('+ ' + m.kind + ' · ' + m.title, () => {
            if (!attached.includes(m.id)) {
              links.push(m)
              attached.push(m.id)
              render()
              store()
            }
          }),
        ),
      )
      if (!hits.length) message('Совпадений нет')
    }
    async function save(remove) {
      const next = rows.filter((x) => x.number !== editing)
      if (!remove) next.push(data())
      next.sort((a, b) => a.number - b.number)
      await synchronize({ load, rev, rows: next })
      sessionStorage.removeItem(draft)
      location.reload()
    }
    submit(form, () => save(false))
    $('delete').onclick = () => confirm('Удалить урок?') && save(true)
    try {
      const old = JSON.parse(sessionStorage.getItem(draft))
      if (old && confirm('Восстановить черновик урока?')) edit(old.row, old.editing)
    } catch {}
  }
  if ($('file')) setupImport(load, preview)
}
function setupImport(load, preview) {
  const fields = {
    number: ['№', /№|номер/],
    title: ['Тема', /тем|содержан/],
    hours: ['Часы', /час/],
    section: ['Раздел', /раздел/],
    date: ['План', /план/],
    actual: ['Факт', /факт/],
    type: ['Тип', /тип|вид/],
    homework: ['Домашнее задание', /домаш|д\/з/],
    note: ['Примечание', /примеч/],
  }
  let tables, epoch1904
  const table = () => tables[Number($('sheet').value)]
  const targets = [...document.querySelectorAll('[data-target]')]
  function map() {
    $('previewRows').replaceChildren()
    const rows = table(),
      start = Number($('start').value) - 1
    const headers = Array.from({ length: Math.max(0, ...rows.map((r) => r.length)) }, (_, i) =>
      rows
        .slice(Math.max(0, start - 3), start)
        .map((r) => r[i])
        .filter(Boolean)
        .join(' ')
        .toLowerCase(),
    )
    for (const block of targets) {
      const grid = block.querySelector('.grid')
      grid.replaceChildren()
      for (const [key, [label, re]] of Object.entries(fields)) {
        const select = element('select', '')
        select.name = key
        select.add(new Option('Пропустить', ''))
        headers.forEach((s, i) =>
          select.add(new Option(i + 1 + ' · ' + s + ' · ' + (rows[start]?.[i] || ''), i)),
        )
        const matches = headers
          .map((s, i) => (re.test(s) && !(key === 'date' && /факт/.test(s)) ? i : -1))
          .filter((i) => i >= 0)
        const normal = (s) => s.replace(/[ -]/g, '').toLowerCase()
        const found =
          matches.find((i) => normal(headers[i]).includes(normal(block.dataset.label))) ??
          (matches.length === 1 ? matches[0] : undefined)
        if (found !== undefined) select.value = found
        const signature =
          'columns-' +
          load +
          '-' +
          block.dataset.target +
          '-' +
          key +
          '-' +
          JSON.stringify(headers).slice(0, 2000)
        try {
          const previous = sessionStorage.getItem(signature)
          if (previous !== null) select.value = previous
        } catch {}
        select.onchange = () => {
          try {
            sessionStorage.setItem(signature, select.value)
          } catch {}
        }
        const item = element('label', label)
        item.append(select)
        grid.append(item)
      }
    }
  }
  function sheet() {
    const index = table().findIndex((r) => r.some((v) => /тема|содержание/i.test(v)))
    const first = table().findIndex(
      (r, i) =>
        i > index &&
        r.some((v) => /^\d+(?:\s*[-–—]\s*\d+)?$/.test(v)) &&
        r.some((v) => /[а-яёa-z]/i.test(v)),
    )
    $('start').value = first < 0 ? index + 2 : first + 1
    map()
  }
  $('file').onchange = async (e) => {
    $('wizard').hidden = true
    $('previewRows').replaceChildren()
    const file = e.target.files[0]
    if (!file) return
    if (file.size > 2097152) return message('Файл больше 2 МБ')
    const ext = file.name.split('.').pop().toLowerCase()
    const result = await post('/cabinet/file?' + new URLSearchParams({ load, ext }), file, true)
    tables = result.tables
    epoch1904 = result.epoch1904
    $('sheet').replaceChildren(
      ...tables.map((t, i) => new Option('№ ' + (i + 1) + ' · строк ' + t.length, i)),
    )
    $('wizard').hidden = false
    sheet()
  }
  $('start').onchange = map
  $('sheet').onchange = sheet
  $('wizard').oninput = () => $('previewRows').replaceChildren()
  $('preview').onclick = async () => {
    $('previewRows').replaceChildren()
    const body = {
      table: table(),
      epoch1904,
      start: $('start').value,
      targets: targets
        .filter((b) => b.querySelector('input').checked)
        .map((b) => ({
          load: b.dataset.target,
          rev: Number(b.dataset.version),
          columns: Object.fromEntries(
            [...b.querySelectorAll('select')]
              .filter((s) => s.value !== '')
              .map((s) => [s.name, Number(s.value)]),
          ),
        })),
    }
    const { results } = await post('/cabinet/import', { ...body, confirm: false })
    preview(
      results.map((g) => ({ ...g, label: g.label + ' · ' + g.hours + ' из ' + g.expected + ' ч' })),
      async () => {
        for (const target of body.targets)
          target.replace = Array.from(
            document.querySelectorAll('[data-replace="' + target.load + '"]:checked'),
            (el) => Number(el.value),
          )
        await post('/cabinet/import', { ...body, confirm: true })
        location.reload()
      },
    )
  }
}

async function synchronize(request) {
  let seen,
    chosen = {}
  const names = {
    row: 'Весь урок',
    title: 'Тема',
    hours: 'Часы',
    section: 'Раздел',
    homework: 'Домашнее задание',
    note: 'Примечание',
    open: 'Видимость',
    materials: 'Материалы',
    actual: 'Фактическая дата',
    date: 'Плановая дата',
    type: 'Тип урока',
    files: 'Закрытые файлы',
  }
  while (true) {
    const result = await post('/cabinet/plan', { ...request, op: 'sync', seen, chosen })
    if (result.ok) return result
    seen = result.seen
    chosen = {}
    for (const conflict of result.conflicts) {
      const dialog = element('dialog', '')
      const choice = (value) =>
        value === null
          ? 'Удалён'
          : typeof value === 'boolean'
            ? value
              ? 'Да'
              : 'Нет'
            : typeof value === 'object'
              ? JSON.stringify(value)
              : String(value)
      const answer = await new Promise((resolve) => {
        dialog.append(
          element('h3', 'Урок №' + conflict.number + ' · ' + names[conflict.field]),
          element('p', 'Ваша правка · ' + choice(conflict.mine)),
          element('p', 'В базе · ' + choice(conflict.latest)),
          button('Оставить мою', () => resolve('mine')),
          button('Взять из базы', () => resolve('latest')),
          button('Отложить', () => resolve(null)),
        )
        dialog.oncancel = () => resolve(null)
        document.body.append(dialog)
        dialog.showModal()
      })
      dialog.remove()
      if (!answer) throw Error('Объединение отложено. Изменения не отправлены.')
      chosen[conflict.key] = answer
    }
  }
}
