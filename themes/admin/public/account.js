'use strict'
const escapeText = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
const date = (value) =>
  value ? new Date(value).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' }) : '—'
const submit = (op, data) => api('account/' + op, 'POST', data)
const values = (form) => Object.fromEntries(new FormData(form))
if (byId('login')) {
  const key = location.hash.slice(1)
  if (/^[a-f0-9]{64}$/.test(key)) {
    history.replaceState(null, '', location.pathname)
    byId('login').hidden = true
    if (byId('signup')) byId('signup').hidden = true
    byId('recover').hidden = false
    document.querySelector('h1').textContent = 'Установка пароля'
  }
  for (const id of ['register', 'recover']) {
    const form = byId(id)
    if (form)
      form.onsubmit = async (e) => {
        e.preventDefault()
        try {
          await api(id, 'POST', { ...values(form), ...(id === 'recover' ? { key } : {}) })
          form.reset()
          if (id === 'recover') location.assign(base + '/login')
          else notice('Заявка отправлена. Дождитесь подтверждения.')
        } catch (err) {
          fail(err)
        }
      }
  }
} else {
  const root = byId('account')
  const labels = {
    home: 'Главная',
    users: 'Пользователи',
    rights: 'Роли и права доступа',
    stats: 'Статистика',
    settings: 'Настройки',
    security: 'Безопасность',
    events: 'Журнал событий',
  }
  const roles = {
    Owner: 'Владелец',
    Teacher: 'Преподаватель',
    Student: 'Ученик',
    Administrator: 'Администратор',
  }
  const permissions = {
    users: 'Управление учениками',
    publish: 'Управление всеми публикациями',
    statistics: 'Статистика',
  }
  const statuses = {
    pending: 'Ожидает подтверждения',
    active: 'Активна',
    blocked: 'Заблокирована',
    archived: 'В архиве',
    invited: 'Приглашение',
  }
  const actions = {
    approve: 'Подтвердить',
    block: 'Заблокировать',
    unblock: 'Разблокировать',
    archive: 'В архив',
    erase: 'Удалить запись',
    invite: 'Выдать ссылку',
    revoke: 'Завершить сеансы',
  }
  const check = (key, title, yes) =>
    `<label><input type="checkbox" name="${key}" ${yes ? 'checked' : ''}>${title}</label>`
  const field = (key, title, value = '', type = 'text') =>
    `<label>${title}<input name="${key}" type="${type}" value="${escapeText(value)}"></label>`
  const save = '<button class="primary">Сохранить</button>'
  let section = ''
  const showResult = (text) => {
    byId('result').hidden = false
    byId('result').textContent = text
    byId('result').scrollIntoView({ block: 'nearest' })
  }
  async function draw(tab) {
    section = tab
    notice('')
    if (byId('publication')) byId('publication').hidden = !!tab
    for (const b of byId('sections').querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(b.dataset.tab === tab))
    root.innerHTML = tab ? `<h1>${labels[tab]}</h1><pre class="surface" id="result" hidden></pre>` : ''
    if (!tab) return
    const d = await api('account?section=' + tab)
    if (section !== tab) return
    if (tab === 'home') {
      root.insertAdjacentHTML(
        'beforeend',
        `<div class="surface" id="overview"><h2>${escapeText(d.login)}</h2>
 <p>${d.roles.map((role) => escapeText(roles[role] || role)).join(' · ')}</p>
 <p>Активных сеансов — ${d.sessions.length}. Защита TOTP ${d.enabled ? 'включена' : 'отключена'}.</p>
 <div class="tools"><button data-tab="security">Управление сеансами</button></div></div>
 ${d.site ? `<div class="surface"><h2>${d.site.maintenance ? 'Регламентные работы' : 'Сайт работает'}</h2><p>Регистрация ${d.site.registration ? 'открыта' : 'закрыта'}.</p><div class="tools"><button data-tab="settings">Изменить настройки</button></div></div>` : ''}`,
      )
    }
    if (tab === 'users' || tab === 'rights') {
      if (tab === 'users')
        root.insertAdjacentHTML(
          'beforeend',
          `<div class="surface"><details><summary>Создать ученика</summary><form id="create"><div class="grid">${[
            ['login', 'Логин'],
            ['surname', 'Фамилия'],
            ['name', 'Имя'],
            ['middle', 'Отчество'],
            ['group', 'Класс с буквой'],
            ['email', 'Электронная почта'],
          ]
            .map(([k, t]) => field(k, t))
            .join('')}</div><button>Создать и выдать ссылку</button></form></details>
 <details><summary>Импорт CSV</summary><form id="batch"><label>До 100 записей, UTF-8<textarea name="csv" rows="5">login,surname,name,middle,group,email\n</textarea></label><input type="file" accept=".csv"><div class="tools"><button value="preview">Предпросмотр</button><button value="import" hidden>Импортировать</button></div></form></details></div>`,
        )
      root.insertAdjacentHTML(
        'beforeend',
        `<div class="surface"><div class="tools"><input id="search" type="search" placeholder="Логин, имя или класс"><select id="state"><option value="">Все статусы</option>${Object.entries(
          statuses,
        )
          .map(([k, t]) => `<option value="${k}">${t}</option>`)
          .join('')}</select></div><div id="records"></div></div>`,
      )
      function list() {
        byId('records').innerHTML =
          d.users
            .map((u) => {
              const title = [
                u.login,
                u.surname,
                u.name,
                u.middle,
                u.email,
                ...(u.classes || []).map((c) => c.group),
              ]
                .filter(Boolean)
                .join(' · ')
              if (
                !title.toLowerCase().includes(byId('search').value.toLowerCase()) ||
                (byId('state').value && byId('state').value !== u.status)
              )
                return ''
              let controls = ''
              if (u.id !== 1 && u.id !== d.id) {
                if (tab === 'rights' && u.status === 'active')
                  controls = `<form data-id="${u.id}" class="rights"><div class="grid"><div>${Object.entries(
                    roles,
                  )
                    .filter(([k]) => k !== 'Owner')
                    .map(([k, t]) => check(k, t, u.roles.includes(k)))
                    .join('')}</div><div>${Object.entries(permissions)
                    .map(([k, t]) => check(k, t, u.permissions.includes(k)))
                    .join(
                      '',
                    )}</div></div><label>По строке на класс. Для преподавателя укажите предмет после запятой<textarea name="classes">${escapeText((u.classes || []).map((c) => [c.group, c.subject].join(',')).join('\n'))}</textarea></label>${save}</form>`
                if (tab === 'users') {
                  const ops = {
                    active: ['invite', 'revoke', 'block', 'archive'],
                    blocked: ['unblock', 'archive'],
                    pending: ['approve', 'archive'],
                    invited: ['invite', 'archive'],
                    archived: d.site ? ['erase'] : [],
                  }[u.status]
                  controls = `<div class="tools">${ops.map((op) => `<button data-op="${op}" data-id="${u.id}">${actions[op]}</button>`).join('')}</div>`
                }
              }
              return `<article><strong>#${u.id} · ${escapeText(title)}</strong><p>${u.roles.map((k) => roles[k]).join(', ')} · ${statuses[u.status]}</p><small>Регистрация ${date(u.created_at)} · Вход ${date(u.last_login)}</small>${controls}</article>`
            })
            .join('') || 'Нет записей'
      }
      byId('state').onchange = byId('search').oninput = list
      list()
      if (byId('batch')) {
        const form = byId('batch')
        form.oninput = () => (form.querySelector('[value=import]').hidden = true)
        form.querySelector('[type=file]').onchange = async (e) => {
          if (e.target.files[0]) form.elements.csv.value = await e.target.files[0].text()
        }
      }
    }
    if (tab === 'settings') {
      const s = d.site,
        a = s.analytics
      root.insertAdjacentHTML(
        'beforeend',
        `<form id="site"><div class="surface"><h2>Состояние сайта</h2><label>Доступ<select name="mode"><option value="on">Сайт работает</option><option value="off" ${s.maintenance ? 'selected' : ''}>Регламентные работы</option></select></label><label>Сообщение<textarea name="message" rows="3" maxlength="500">${escapeText(s.message)}</textarea></label>${check('registration', 'Самостоятельная регистрация учеников', s.registration)}</div>
 <div class="surface"><h2>Аналитика</h2>${field('retention', 'Срок хранения статистики в днях', s.retention, 'number')}<p>Внешние счётчики не запускаются. Настройки сохраняются для будущего подключения после получения согласия.</p><div class="grid"><div>${check('yandex', 'Яндекс Метрика', a.yandex)}${field('ya', 'Номер счётчика', a.ya)}</div><div>${check('google', 'Google Analytics 4', a.google)}${field('ga', 'Идентификатор G-…', a.ga)}</div></div></div>${save} <button type="button" data-tab="security">Безопасность</button></form>`,
      )
    }
    if (tab === 'security') {
      const auth = field('current', 'Текущий пароль', '', 'password'),
        code = field('code', 'Код приложения или резервный код')
      root.insertAdjacentHTML(
        'beforeend',
        `<div class="surface"><h2>Двухфакторная защита · ${d.enabled ? 'включена' : 'отключена'}</h2><form id="factor">${auth}<div id="code" ${d.enabled ? '' : 'hidden'}>${code}</div><button value="${d.enabled ? 'disable' : 'begin'}">${d.enabled ? 'Отключить TOTP' : 'Подключить TOTP'}</button></form></div>
 <form id="password" class="surface"><h2>Смена пароля</h2>${auth}${field('password', 'Новый пароль от 12 символов', '', 'password')}${d.enabled ? code : ''}${save}</form>
 <div class="surface"><h2>Активные сеансы · ${escapeText(d.login)}</h2>${d.sessions.map((s) => `<article>С ${date(s.created_at)} до ${date(s.expires_at)} <button data-session="${s.session_id}">Завершить</button></article>`).join('')}<button data-session="">Завершить все</button></div>`,
      )
    }
    if (tab === 'events')
      root.insertAdjacentHTML(
        'beforeend',
        `<div class="surface">${d.events.map((e) => `<article><small>${date(e.stamp)} · ${e.actor ? '#' + e.actor : 'Гость'}</small><p>${escapeText(actions[e.action] || labels[e.action] || { begin: 'Начало подключения TOTP', confirm: 'Подключение TOTP', disable: 'Отключение TOTP', password: 'Смена пароля' }[e.action] || e.action)} ${e.target ? '#' + e.target : ''}</p></article>`).join('')}</div>`,
      )
    if (tab === 'stats') await renderReport(root)
  }
  async function done(r) {
    if (r.logout) return location.assign(base + '/login')
    await draw(section)
    if (r.links)
      showResult(
        'Передайте каждому только его ссылку. Срок 30 минут.\n' +
          r.links.map((l) => l.login + ' ' + location.origin + base + '/login#' + l.key).join('\n'),
      )
    else notice('Сохранено')
  }
  root.onsubmit = async (e) => {
    e.preventDefault()
    const f = e.target,
      v = values(f)
    try {
      let op = f.id
      if (op === 'batch') {
        op = e.submitter.value
        if (op === 'preview') {
          const { preview } = await submit(op, v)
          showResult(
            preview
              .map((r) => Object.values(r).slice(0, -1).join(' ') + (r.duplicate ? ' · ДУБЛЬ' : ''))
              .join('\n'),
          )
          f.querySelector('[value=import]').hidden = preview.some((r) => r.duplicate)
          return
        }
      }
      if (f.className === 'rights') {
        const selected = (o) => Object.keys(o).filter((k) => v[k])
        return await done(
          await submit('rights', {
            id: Number(f.dataset.id),
            roles: selected(roles),
            permissions: selected(permissions),
            classes: v.classes
              .split('\n')
              .filter(Boolean)
              .map((line) => {
                const [group, subject = ''] = line.split(',')
                return { group, subject }
              }),
          }),
        )
      }
      if (op === 'site')
        return await done(
          await submit(op, {
            maintenance: v.mode === 'off',
            registration: !!v.registration,
            message: v.message,
            retention: Number(v.retention),
            analytics: { ya: v.ya, ga: v.ga, yandex: !!v.yandex, google: !!v.google },
          }),
        )
      if (op === 'factor') {
        const r = await submit(e.submitter.value, v)
        if (r.image) {
          byId('code').hidden = false
          byId('code').insertAdjacentHTML(
            'afterbegin',
            `<img src="${escapeText(r.image)}" alt="QR для приложения"><p>${escapeText(r.secret)}</p>`,
          )
          e.submitter.value = 'confirm'
          e.submitter.textContent = 'Подтвердить подключение'
          return
        }
        if (r.codes) {
          root.innerHTML =
            '<h1>Сохраните резервные коды вне сайта</h1><pre id="result" class="surface"></pre><a href="' +
            base +
            '/login">Войти заново</a>'
          return showResult(r.codes.join('\n'))
        }
        return await done(r)
      }
      await done(await submit(op, v))
    } catch (err) {
      fail(err)
    }
  }
  root.onclick = async (e) => {
    const { tab, op, id, session } = e.target.dataset
    try {
      if (tab) await draw(tab)
      if (op && confirm(actions[op] + ' · №' + id + '?'))
        await done(await submit(op, { id: Number(id) }))
      if (session !== undefined) await done(await submit('end', { session: session || undefined }))
    } catch (err) {
      fail(err)
    }
  }
  api('account')
    .then((d) => {
      const menu = byId('sections')
      for (const tab of [
        'home',
        d.manage && 'users',
        d.site && 'rights',
        d.statistics && 'stats',
        d.site && 'settings',
        'security',
        d.site && 'events',
      ].filter(Boolean)) {
        const button = document.createElement('button')
        button.textContent = labels[tab]
        button.dataset.tab = tab
        button.onclick = () => draw(tab).catch(fail)
        if (tab === 'home') menu.prepend(button)
        else menu.append(button)
      }
      if (byId('publication')) {
        for (const id of ['materials', 'comics'])
          byId(id).addEventListener('click', () => {
            section = ''
            root.innerHTML = ''
            byId('publication').hidden = false
            for (const b of menu.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed', 'false')
          })
      } else {
        byId('logout').onclick = () =>
          api('logout', 'POST')
            .then(() => location.assign(base + '/login'))
            .catch(fail)
        return draw('security')
      }
    })
    .catch(fail)
}
async function renderReport(root) {
  root.insertAdjacentHTML(
    'beforeend',
    `<div class="surface"><div class="tools"><select id="period" aria-label="Период"><option value="today">Сегодня</option><option value="yesterday">Вчера</option><option value="week" selected>Последние 7 дней</option><option value="month">Последние 30 дней</option><option value="current">Текущий месяц</option><option value="previous">Предыдущий месяц</option><option value="custom">Свой период</option></select><input aria-label="С" type="date" id="from" hidden><input aria-label="По" type="date" id="to" hidden><a id="csv">Скачать CSV</a></div><small>Москва · события, без подсчёта уникальных посетителей</small></div><div id="report"></div>`,
  )
  const period = byId('period'),
    from = byId('from'),
    to = byId('to'),
    report = byId('report'),
    csv = byId('csv')
  let version = 0
  async function refresh() {
    const n = ++version
    const custom = period.value === 'custom'
    from.hidden = to.hidden = !custom
    report.textContent = ''
    csv.hidden = true
    if (custom && (!from.value || !to.value)) return
    const path =
      'statistics?period=' + period.value + (custom ? '&from=' + from.value + '&to=' + to.value : '')
    const rows = await api(path)
    if (n !== version) return
    csv.hidden = false
    csv.href = base + '/' + path + '&csv=1'
    const count = (kind) => rows.filter((r) => r.kind_code === kind).reduce((sum, r) => sum + r.hits, 0)
    const views = count('page') + count('pdf') + count('comic')
    report.innerHTML = `<div class="surface grid">${[
      ['Просмотры', views],
      ['Открытия PDF', count('pdf')],
      ['Скачивания PDF', count('download')],
      ['Комиксы', count('comic')],
    ]
      .map(([name, total]) => `<div><small>${name}</small><h2>${total}</h2></div>`)
      .join('')}</div>`
    for (const [key, title] of [
      ['day', 'Просмотры по дням'],
      ['material', 'Материалы'],
      ['subject', 'Предметы'],
      ['grade', 'Классы'],
    ]) {
      const sums = new Map()
      for (const row of rows) {
        if (!row[key] || row.kind_code === 'download') continue
        const name = key === 'material' ? row.title + ' · ' + row.material : row[key]
        sums.set(name, (sums.get(name) || 0) + row.hits)
      }
      const items = [...sums]
      if (key !== 'day') items.sort((a, b) => b[1] - a[1])
      const max = items.reduce((m, r) => Math.max(m, r[1]), 1)
      report.insertAdjacentHTML(
        'beforeend',
        `<div class="surface"><h2>${title}</h2>${items.length ? '<table><tbody>' + items.map(([label, num]) => `<tr><td>${escapeText(label)}</td><td style="width:32%"><progress max="${max}" value="${num}"></progress></td><td>${num}</td></tr>`).join('') + '</tbody></table>' : 'Пока нет просмотров'}</div>`,
      )
    }
  }
  period.onchange = from.onchange = to.onchange = () => refresh().catch(fail)
  await refresh()
}
