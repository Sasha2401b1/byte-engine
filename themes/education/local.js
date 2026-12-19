'use strict'
const localDB = new Promise((resolve, reject) => {
  const request = indexedDB.open('byte-education', 1)
  request.onupgradeneeded = () => request.result.createObjectStore('plans')
  request.onerror = () => reject(request.error)
  request.onsuccess = () => resolve(request.result)
})
async function records(action) {
  const db = await localDB
  return new Promise((resolve, reject) => {
    const tx = db.transaction('plans', 'readwrite')
    const request = action(tx.objectStore('plans'))
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(Error('Не удалось записать копию. Проверьте свободное место'))
  })
}
const bytes = new TextEncoder()
async function deriveKey(password, salt) {
  const source = await crypto.subtle.importKey('raw', bytes.encode(password), 'PBKDF2', false, [
    'deriveKey',
  ])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, hash: 'SHA-256', iterations: 600000 },
    source,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}
async function persist(id, key, salt, snapshot) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const body = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    bytes.encode(JSON.stringify(snapshot)),
  )
  await records((store) => store.put({ salt, iv, body }, id))
}
if ($('prepare')) {
  submit($('prepare'), async () => {
    if (!navigator.serviceWorker || !crypto.subtle) return message('Нужен HTTPS или локальный стенд')
    const password = $('localPassword').value
    if (password !== $('confirmPassword').value) return message('Пароли не совпадают')
    const registration = await navigator.serviceWorker.register('/cabinet/offline/worker.js')
    const worker = registration.installing || registration.waiting || registration.active
    if (worker.state !== 'activated')
      await new Promise((resolve, reject) => {
        worker.onstatechange = () => {
          if (worker.state === 'activated') resolve()
          if (worker.state === 'redundant') reject(Error('Не удалось установить автономный редактор'))
        }
      })
    const salt = crypto.getRandomValues(new Uint8Array(16))
    const key = await deriveKey(password, salt)
    const id = new Date().toISOString()
    const data = $('plan').dataset
    await persist(id, key, salt, {
      account: Number(data.account),
      load: Number(data.load),
      title: data.title,
      rev: Number(data.rev),
      rows: JSON.parse(data.rows),
      slots: JSON.parse(data.slots),
    })
    $('prepare').reset()
    location.assign('/cabinet/offline/#' + encodeURIComponent(id))
  })
}
if ($('unlock')) {
  const form = $('offlineForm'),
    select = $('localRows')
  let snapshot,
    key,
    id,
    salt,
    pending = Promise.resolve()
  records((store) => store.getAllKeys()).then((keys) => {
    for (const k of keys.reverse()) $('copies').add(new Option(new Date(k).toLocaleString('ru-RU'), k))
    const target = decodeURIComponent(location.hash.slice(1))
    if (keys.includes(target)) $('copies').value = target
    if (!keys.length) message('Копий пока нет. Сохраните план из кабинета преподавателя.')
  })
  function saveLocal() {
    const saved = structuredClone(snapshot)
    pending = pending.catch(() => {}).then(() => persist(id, key, salt, saved))
    return pending
  }
  const field = (k) => form.elements.namedItem(k)
  function showRow() {
    form.reset()
    const row = snapshot.draft ||
      snapshot.rows.find((x) => x.number === Number(select.value)) || { hours: 1 }
    for (const [k, v] of Object.entries(row)) {
      const input = field(k)
      if (!input) continue
      if (input.type === 'checkbox') input.checked = v
      else input.value = v
    }
    $('dropLesson').hidden = !select.value
  }
  function show(number = '') {
    select.replaceChildren(
      new Option('Новый урок', ''),
      ...snapshot.rows.map((x) => new Option(x.number + ' · ' + x.title, x.number)),
    )
    select.value = String(number)
    showRow()
  }
  submit($('unlock'), async () => {
    id = $('copies').value
    const item = await records((store) => store.get(id))
    salt = item.salt
    try {
      key = await deriveKey($('pass').value, salt)
      snapshot = JSON.parse(
        new TextDecoder().decode(
          await crypto.subtle.decrypt({ name: 'AES-GCM', iv: item.iv }, key, item.body),
        ),
      )
    } catch {
      return message('Проверьте пароль и целостность копии')
    }
    $('pass').value = ''
    $('unlock').hidden = true
    $('localPlan').hidden = false
    $('localTitle').textContent = snapshot.title
    $('weekly').replaceChildren(
      ...snapshot.slots.map((s) =>
        element(
          'p',
          ['', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'][s.weekday] +
            ' · №' +
            s.period +
            ' · ' +
            s.begins +
            '–' +
            s.finishes +
            ' ' +
            s.location +
            ' ' +
            ['', 'I неделя', 'II неделя'][s.parity],
        ),
      ),
    )
    show(snapshot.editing ?? snapshot.rows[0]?.number)
    message(
      snapshot.draft
        ? 'Черновик восстановлен. Запишите его в копию.'
        : 'Открыта локальная версия №' + snapshot.rev,
    )
  })
  function readRow() {
    return {
      ...values(form),
      number: Number(field('number').value),
      hours: Number(field('hours').value),
      open: field('open').checked,
      fixed: field('fixed').checked,
    }
  }
  form.oninput = async (e) => {
    if (e.target.name === 'date') field('fixed').checked = !!e.target.value
    snapshot.draft = readRow()
    snapshot.editing = select.value
    await saveLocal()
    message('Черновик сохранён на устройстве. Запишите его в копию перед синхронизацией.')
  }
  select.onchange = async () => {
    if (snapshot.draft && !confirm('Отменить незаписанные правки урока?')) {
      select.value = snapshot.editing
      return
    }
    delete snapshot.draft
    delete snapshot.editing
    showRow()
    await saveLocal()
  }
  async function commit(remove) {
    const old = snapshot.rows.find((x) => x.number === Number(select.value))
    const row = { ...old, ...readRow() }
    const next = snapshot.rows.filter((x) => x !== old)
    if (!remove) {
      if (next.some((x) => x.number === row.number)) return message('Номер урока уже занят')
      next.push(row)
    }
    snapshot.rows = next.sort((a, b) => a.number - b.number)
    delete snapshot.draft
    delete snapshot.editing
    await saveLocal()
    show(remove ? '' : row.number)
    message('Изменения записаны на устройстве')
  }
  submit(form, () => commit(false))
  $('dropLesson').onclick = () => confirm('Удалить урок из копии?') && commit(true)
  $('forget').onclick = async () => {
    if (!confirm('Удалить эту копию, включая неотправленные правки?')) return
    await pending
    await records((store) => store.delete(id))
    location.reload()
  }
  $('lock').onclick = async () => {
    await pending
    location.reload()
  }
  $('sync').onclick = async () => {
    if (snapshot.draft) return message('Сначала запишите черновик в копию')
    await pending
    $('localPlan').inert = true
    try {
      const identity = await fetch('/cabinet/identity', { cache: 'no-store' })
      if (!identity.ok) return message('Для синхронизации войдите в кабинет')
      const user = await identity.json()
      if (user.account !== snapshot.account) return message('Войдите под исходной учётной записью')
      csrf = user.csrf
      const result = await synchronize({ load: snapshot.load, rev: snapshot.rev, rows: snapshot.rows })
      snapshot.rows = result.rows
      snapshot.rev = result.rev
      await saveLocal()
      show(snapshot.rows[0]?.number)
      message('Синхронизировано · версия ' + result.rev)
    } finally {
      $('localPlan').inert = false
    }
  }
  window.addEventListener('pagehide', () => {
    snapshot = key = null
    $('localPlan').hidden = true
    form.reset()
  })
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload()
  })
}
