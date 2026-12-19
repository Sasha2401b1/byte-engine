'use strict'
const byId = (id) => document.getElementById(id)
const csrf = document.querySelector('meta[name=csrf]').content
async function api(path, method = 'GET', data) {
  const file = data instanceof File
  const response = await fetch('/admin/' + path, {
    method,
    headers: {
      'x-csrf-token': csrf,
      ...(data
        ? {
            'content-type': file
              ? path === 'comics'
                ? 'application/zip'
                : 'application/pdf'
              : 'application/json',
          }
        : {}),
    },
    body: file ? data : JSON.stringify(data),
  })
  if (response.status === 401 && path !== 'login') location.assign('/admin/login')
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
      location.assign('/admin')
    } catch (e) {
      fail(e)
    }
  }
} else {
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
  function showList() {
    const list = byId('list')
    list.replaceChildren()
    const visible = cards.filter(
      (c) =>
        (c.kind === 'c') === comic && c.title.toLowerCase().includes(byId('filter').value.toLowerCase()),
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
    for (const card of visible) {
      const row = make('article', '', 'row')
      const text = make('div', '')
      text.append(
        make('strong', card.title),
        make(
          'small',
          [card.subjectName, card.grade + ' класс', card.typeName, card.date]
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
    byId('open').href = (comic ? '/admin/comics/' : '/admin/pdf/') + fileId
  }
  function editor(card) {
    current = card
    fileId = card?.fileId
    notice('')
    form.reset()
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
    byId('hint').textContent = card ? 'Выберите новый файл только для замены.' : ''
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
      fileId = result.fileId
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
      .then(() => location.assign('/admin/login'))
      .catch(fail)
  byId('add').onclick = () => editor(null)
  byId('back').onclick = closeEditor
  function tab(isComic) {
    comic = isComic
    byId('heading').textContent = comic ? 'Комиксы' : 'Учебные материалы'
    byId('add').textContent = comic ? '+ Добавить ZIP' : '+ Добавить PDF'
    byId('materials').setAttribute('aria-pressed', String(!comic))
    byId('comics').setAttribute('aria-pressed', String(comic))
    byId('filter').value = ''
    closeEditor()
  }
  byId('materials').onclick = () => tab(false)
  byId('comics').onclick = () => tab(true)
  byId('filter').oninput = showList
  refresh().catch(fail)
}
