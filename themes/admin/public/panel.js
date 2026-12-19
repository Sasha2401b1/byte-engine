'use strict'
const byId = (id) => document.getElementById(id)
const base = document.querySelector('meta[name=base]').content
const csrf = document.querySelector('meta[name=csrf]').content
async function api(path, method = 'GET', data) {
  const file = data instanceof File
  const response = await fetch(base + '/' + path, {
    method,
    headers: {
      'x-csrf-token': csrf,
      ...(data
        ? {
            'content-type': file
              ? path === 'step'
                ? 'application/step'
                : path === 'comics'
                  ? 'application/zip'
                  : 'application/pdf'
              : 'application/json',
          }
        : {}),
    },
    body: file ? data : JSON.stringify(data),
  })
  if (response.status === 401 && path !== 'login') location.assign(base + '/login')
  const value = await response.json()
  if (!response.ok) throw Error(value.error || 'Ошибка запроса')
  return value
}
function notice(text, error = false) {
  const el = byId('message')
  el.classList.toggle('error', error)
  el.textContent = text
  if (text) el.scrollIntoView({ block: 'nearest' })
}
const fail = (e) => notice(e.message, true)
if (byId('login')) {
  byId('login').onsubmit = async (event) => {
    event.preventDefault()
    try {
      await api('login', 'POST', Object.fromEntries(new FormData(event.target)))
      location.assign(base)
    } catch (e) {
      fail(e)
    }
  }
} else if (byId('material')) {
  const form = byId('material')
  let comic = false,
    cards = [],
    current = null,
    fileId = null,
    busy = false
  const field = (name) => form.elements.namedItem(name)
  const setBusy = (on) => {
    busy = on
    for (const el of document.querySelectorAll('button,input,select,textarea')) el.disabled = on
  }
  const make = (tag, text, cls = '') => {
    const el = document.createElement(tag)
    el.className = cls
    el.textContent = text
    return el
  }
  let page = 0,
    links = []
  const filters = {}
  for (const key of ['subject', 'grade', 'kind']) {
    const select = field(key).cloneNode(true)
    select.name = ''
    select.required = false
    select.options[0].textContent = { subject: 'Все предметы', grade: 'Все классы', kind: 'Все типы' }[
      key
    ]
    select.setAttribute('aria-label', select.options[0].textContent)
    filters[key] = select
    byId('filters').append(select)
  }
  byId('filters').onchange = () => {
    page = 0
    showList()
  }
  byId('prev').onclick = () => {
    page--
    showList()
  }
  byId('next').onclick = () => {
    page++
    showList()
  }
  function showList() {
    const list = byId('list')
    list.replaceChildren()
    const visible = cards.filter(
      (c) =>
        (c.kind === 'c') === comic &&
        c.trashed === (byId('statusFilter').value === 'trash') &&
        (!byId('statusFilter').value || c.trashed || c.status === byId('statusFilter').value) &&
        (comic || !filters.kind.value || c.kind === filters.kind.value) &&
        [c, ...c.lessons].some(
          (l) =>
            (!filters.grade.value || String(l.grade) === filters.grade.value) &&
            (!filters.subject.value || l.subject === filters.subject.value),
        ) &&
        [c.title, c.description, c.id, c.section, ...c.attachments.map((a) => a.label)]
          .join(' ')
          .toLowerCase()
          .includes(byId('filter').value.toLowerCase()),
    )
    byId('count').textContent = 'Найдено: ' + visible.length
    if (!visible.length)
      list.append(
        make(
          'p',
          byId('filter').value
            ? 'Ничего не найдено'
            : comic
              ? 'Добавьте первый выпуск из ZIP.'
              : 'Загрузите первый PDF, чтобы подготовить урок.',
          'empty',
        ),
      )
    const pages = Math.max(1, Math.ceil(visible.length / 20))
    page = Math.max(0, Math.min(page, pages - 1))
    byId('page').textContent = page + 1 + ' / ' + pages
    byId('next').hidden = page + 1 >= pages
    byId('prev').hidden = !page
    for (const card of visible.slice(page * 20, page * 20 + 20)) {
      const row = make('article', '', 'row')
      const text = make('div', '')
      text.append(
        make('strong', card.title),
        make(
          'small',
          [
            card.subjectName,
            card.grade + (card.section ? '-' + card.section : '') + ' класс',
            card.typeName,
            card.date,
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      )
      const live = card.status === 'published'
      const edit = make('button', 'Изменить')
      edit.onclick = () => editor(card)
      row.append(
        text,
        make('span', live ? 'Опубликовано' : 'Черновик', live ? 'badge live' : 'badge'),
        edit,
      )
      list.append(row)
    }
  }
  function closeEditor() {
    byId('library').hidden = false
    byId('editor').hidden = true
    notice('')
    showList()
  }
  async function refresh() {
    cards = await api('materials')
    byId('filter').value = ''
    closeEditor()
  }
  function preview() {
    byId('open').hidden = !fileId
    byId('open').href = (comic ? base + '/comics/' : base + '/pdf/') + fileId
  }
  function action(label, fn) {
    const b = make('button', label)
    b.type = 'button'
    b.onclick = fn
    return b
  }
  function lessonRow(l) {
    const row = make('div', '', 'tools')
    for (const name of ['subject', 'grade', 'section', 'lesson', 'date']) {
      const el = field(name).cloneNode(true)
      el.removeAttribute('name')
      el.dataset.key = name
      el.value = l?.[name] ?? (name === 'section' ? '' : field(name).value)
      el.setAttribute('aria-label', field(name).parentElement.firstChild.textContent)
      row.append(el)
    }
    row.append(action('Отвязать урок', () => row.remove()))
    byId('lessons').append(row)
  }
  byId('addLesson').onclick = () => lessonRow()
  function drawLinks() {
    byId('links').replaceChildren()
    fileId = links[0]?.fileId
    preview()
    links.forEach((a, i) => {
      const row = make('div', '', 'tools')
      const label = make('input', '')
      label.maxLength = 200
      label.placeholder = 'Название вложения'
      label.value = a.label
      label.oninput = () => {
        a.label = label.value
      }
      row.append(make('strong', (i ? i + 1 + '. ' : 'Основной · ') + a.format.toUpperCase()), label)
      const move = (n) => {
        links.splice(i, 1)
        links.splice(n, 0, a)
        drawLinks()
      }
      if (i && !comic && a.format === 'pdf') row.append(action('Сделать основным', () => move(0)))
      if (i > 1) row.append(action('Выше', () => move(i - 1)))
      if (i && i < links.length - 1) row.append(action('Ниже', () => move(i + 1)))
      if (i) {
        const replace = make('input', '')
        replace.type = 'file'
        replace.accept = '.pdf,.step,.stp'
        replace.onchange = () => extra(replace, i)
        const picker = make('label', 'Заменить')
        picker.append(replace)
        row.append(
          picker,
          action('Отвязать файл', () => {
            links.splice(i, 1)
            drawLinks()
          }),
        )
      }
      if (a.format === 'pdf') {
        const anchor = make('a', 'Посмотреть PDF')
        anchor.target = '_blank'
        anchor.href = base + '/pdf/' + a.fileId
        row.append(anchor)
      }
      byId('links').append(row)
    })
  }
  async function extra(input, i) {
    const file = input.files[0]
    if (!file) return
    if (!fileId) {
      input.value = ''
      return notice('Сначала выберите основной файл', true)
    }
    setBusy(true)
    try {
      const format = /\.pdf$/i.test(file.name) ? 'pdf' : 'step'
      const result = await api(format, 'POST', file)
      links[i] = { fileId: result.fileId, format, label: links[i]?.label || file.name.slice(0, 200) }
      drawLinks()
    } catch (e) {
      fail(e)
    } finally {
      input.value = ''
      setBusy(false)
    }
  }
  byId('extra').onchange = (e) => extra(e.target, links.length)
  byId('previous').onclick = async () => {
    if (!confirm('Вернуть предыдущую версию в черновики?')) return
    try {
      await api('previous/' + current.id, 'POST', { revision: current.revision })
      await refresh()
    } catch (e) {
      fail(e)
    }
  }
  byId('trash').onclick = () => {
    if (current.trashed || confirm('Снять материал с публикации и переместить в корзину?'))
      form.requestSubmit(byId('draftTrash'))
  }
  const trashButton = make('button', '')
  trashButton.id = 'draftTrash'
  trashButton.value = 'draft'
  trashButton.hidden = true
  form.append(trashButton)
  function editor(card) {
    current = card
    fileId = card?.fileId
    notice('')
    form.reset()
    byId('previous').hidden = !card || card.revision < 2
    byId('trash').hidden = !card
    byId('trash').textContent = card?.trashed ? 'Восстановить в черновики' : 'В корзину'
    byId('parent').replaceChildren(
      new Option('Самостоятельная карточка', ''),
      ...cards
        .filter((x) => (x !== card && !x.parent && !x.trashed) || x.id === card?.parent)
        .map((x) => new Option(x.grade + ' · ' + x.title, x.id)),
    )
    byId('parent').value = card?.parent ?? ''
    const reuse = byId('reuse')
    reuse.replaceChildren(new Option('Выберите вложение', ''))
    const choices = new Map()
    for (const item of cards)
      for (const a of item.attachments) {
        if (choices.has(a.fileId) || a.format === 'comic') continue
        choices.set(a.fileId, a)
        reuse.append(new Option(item.title + ' · ' + (a.label || a.format), a.fileId))
      }
    reuse.onchange = () => {
      const a = choices.get(reuse.value)
      reuse.value = ''
      if (!a) return
      if (!links.length && (comic || a.format !== 'pdf'))
        return notice('Сначала выберите основной файл', true)
      links.push({ ...a })
      drawLinks()
    }
    links = structuredClone(card?.attachments ?? [])
    drawLinks()
    byId('lessons').replaceChildren()
    card?.lessons.forEach(lessonRow)
    byId('upload').accept = comic ? '.zip,application/zip' : '.pdf,application/pdf'
    byId('fileLabel').textContent = comic ? 'Фрагменты WebP · ZIP до 32 МБ' : 'Файл PDF · до 20 МБ'
    field('kind').closest('label').hidden = comic
    field('kind').required = !comic
    byId('picked').textContent = 'Выбрать файл'
    if (card)
      for (const [fieldName, value] of Object.entries(card)) {
        const input = field(fieldName)
        if (input) input.value = value ?? ''
      }
    byId('hint').textContent =
      card && comic
        ? card.studio
          ? 'Страницы меняются в студии. Здесь редактируется карточка.'
          : 'Старый выпуск. Доступны правка карточки и замена ZIP. Слои из фрагментов не восстанавливаются.'
        : card
          ? 'Выберите новый файл только для замены.'
          : ''
    byId('editorTitle').textContent = card ? 'Редактирование' : comic ? 'Новый комикс' : 'Новый материал'
    const live = card?.status === 'published'
    byId('publish').textContent = live ? 'Сохранить изменения' : 'Опубликовать'
    byId('draft').textContent = live ? 'Снять с публикации' : 'Сохранить черновик'
    preview()
    byId('library').hidden = true
    byId('editor').hidden = false
  }
  byId('upload').onchange = async (e) => {
    const file = e.target.files[0]
    if (!file) return
    byId('picked').textContent = file.name
    notice('')
    setBusy(true)
    byId('hint').textContent = 'Проверяем файл…'
    try {
      if (comic) {
        if (!/\.zip$/i.test(file.name) || file.size > 32 * 1024 * 1024)
          throw Error('Выберите ZIP до 32 МБ')
      } else if (!/\.pdf$/i.test(file.name) || file.size > 20 * 1024 * 1024)
        throw Error('Выберите PDF до 20 МБ')
      const result = await api(comic ? 'comics' : 'pdf', 'POST', file)
      links[0] = { fileId: result.fileId, format: comic ? 'comic' : 'pdf', label: links[0]?.label || '' }
      drawLinks()
      for (const [name, value] of Object.entries(result.suggestions)) {
        if (!field(name).value && value) field(name).value = value
      }
      byId('hint').textContent =
        result.pages +
        ' стр. ' +
        (result.duplicate ? 'Файл уже загружен. ' : '') +
        (result.suggestions.description ? 'Проверьте заполненные поля.' : 'Заполните поля вручную.')
      preview()
    } catch (err) {
      e.target.value = ''
      byId('picked').textContent = 'Выбрать файл'
      byId('hint').textContent = fileId ? 'Сохранён предыдущий файл.' : 'Загрузите другой файл.'
      fail(err)
    } finally {
      setBusy(false)
    }
  }
  byId('review').onclick = () => {
    if (!form.reportValidity()) return
    if (!fileId) return notice('Сначала прикрепите файл', true)
    const summary = byId('summary')
    const subject = field('subject').selectedOptions[0].text
    const grade = [field('grade').value, field('section').value].filter(Boolean).join('-')
    const type = comic ? 'Комикс' : field('kind').selectedOptions[0].text
    const open = make('a', 'Открыть основной файл')
    open.href = byId('open').href
    open.target = '_blank'
    summary
      .querySelector('article')
      .replaceChildren(
        make(
          'small',
          [
            subject,
            grade + ' класс',
            type,
            field('lesson').value && 'Урок № ' + field('lesson').value,
            field('date').value,
          ]
            .filter(Boolean)
            .join(' · '),
        ),
        make('h2', field('title').value),
        make('p', field('description').value),
        ...links.map((a) => make('p', a.label || a.format.toUpperCase())),
        open,
      )
    summary.showModal()
  }
  byId('dismiss').onclick = () => byId('summary').close()
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (busy) return
    if (!fileId) return notice('Сначала прикрепите файл', true)
    const status = e.submitter.value
    const body = {
      ...Object.fromEntries(new FormData(form)),
      fileId,
      status,
      revision: current?.revision,
      attachments: links,
      parent: byId('parent').value || null,
      trashed: e.submitter === trashButton && !current.trashed,
      lessons: Array.from(byId('lessons').children, (row) =>
        Object.fromEntries(
          Array.from(row.querySelectorAll('[data-key]'), (el) => [
            el.dataset.key,
            el.dataset.key === 'lesson'
              ? Number(el.value) || null
              : el.dataset.key === 'date'
                ? el.value || null
                : el.value,
          ]),
        ),
      ),
      kind: comic ? 'c' : field('kind').value,
    }
    setBusy(true)
    try {
      await api('materials' + (current ? '/' + current.id : ''), current ? 'PUT' : 'POST', body)
      await refresh()
      notice(status === 'published' ? 'Материал опубликован' : 'Материал сохранён в черновиках')
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }
  byId('logout').onclick = () =>
    api('logout', 'POST')
      .then(() => location.assign(base + '/login'))
      .catch(fail)
  byId('add').onclick = () => editor(null)
  byId('back').onclick = closeEditor
  function tab(isComic) {
    page = 0
    comic = isComic
    filters.kind.hidden = comic
    byId('heading').textContent = comic ? 'Комиксы' : 'Учебные материалы'
    byId('add').textContent = comic ? '+ Добавить ZIP' : '+ Добавить PDF'
    byId('materials').setAttribute('aria-pressed', String(!comic))
    byId('comics').setAttribute('aria-pressed', String(comic))
    byId('filter').value = ''
    closeEditor()
  }
  byId('materials').onclick = () => tab(false)
  byId('comics').onclick = () => tab(true)
  byId('filter').oninput = () => {
    page = 0
    showList()
  }
  refresh()
    .then(() => {
      const card = cards.find((x) => location.hash === '#material=' + x.id)
      if (card) {
        byId(card.kind === 'c' ? 'comics' : 'materials').click()
        editor(card)
      }
    })
    .catch(fail)
}
