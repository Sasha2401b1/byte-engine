const root = document.querySelector('[name=base]').content + '/studio/network/'
const csrf = document.querySelector('[name=csrf]').content
async function api(path, body) {
  const r = await fetch(root + path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'x-csrf-token': csrf, 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  })
  const value = await r.json()
  if (!r.ok) throw Error(value.error || 'Ошибка подключения')
  return value
}
function date(value) {
  return value ? new Date(value).toLocaleString('ru-RU') : 'ещё не было'
}
function create(item, messages) {
  const section = document.querySelector('#service').content.firstElementChild.cloneNode(true)
  const find = (s) => section.querySelector(s),
    form = find('form'),
    input = (k) => form.elements.namedItem(k)
  const id = item.id
  section.id = id
  find('h2').textContent = item.name
  if (id === 'xai') find('h2').after('Подготовка подключения. Доступна только проверка списка моделей.')
  function display(data) {
    item = data
    const cfg = item.config
    const status = !item.available
      ? messages.profile
      : item.failure
        ? messages[item.failure]
        : item.checked
          ? 'Проверка пройдена'
          : 'Проверка не выполнялась'
    find('.state').textContent = (cfg.enabled ? 'Включено' : 'Выключено') + ' · ' + status
    find('.timing').textContent =
      'Последняя успешная проверка — ' +
      date(item.succeeded) +
      ' · Время отклика — ' +
      (item.latency == null ? 'нет данных' : item.latency + ' мс')
    find('.resume').hidden = !item.held
    find('.resume').textContent = 'Продолжить очередь (' + item.held + ')'
    const history = find('.history')
    history.textContent = item.errors.length ? '' : 'Ошибок нет'
    for (const e of item.errors) {
      const p = document.createElement('p')
      p.textContent = date(e.at) + ' · ' + e.profile + ' · ' + messages[e.reason]
      history.append(p)
    }
    const select = input('profile')
    select.replaceChildren()
    for (const name of item.profiles)
      select.add(new Option(name === 'system' ? 'Системный маршрут' : name, name))
    if (!item.profiles.includes(cfg.profile))
      select.add(new Option(cfg.profile + ' · недоступен', cfg.profile))
    for (const [k, v] of Object.entries(cfg)) {
      if (k === 'enabled') input(k).checked = v
      else input(k).value = v
    }
  }
  let dirty = false
  form.oninput = () => {
    dirty = true
    find('output').textContent = 'Сохраните изменения перед проверкой.'
  }
  async function execute(action) {
    const output = find('output')
    if (action && dirty) {
      output.textContent = 'Сначала сохраните изменения.'
      return
    }
    const value = { enabled: input('enabled').checked, profile: input('profile').value }
    for (const name of ['connect', 'response', 'retries']) value[name] = Number(input(name).value)
    if (
      !action &&
      id === 'openai' &&
      item.config.enabled &&
      !value.enabled &&
      !confirm(
        'Отключить генерацию и отменить ожидающие задания OpenAI? Уже отправленные запросы могут быть оплачены.',
      )
    )
      return
    if (
      action === '/resume' &&
      !confirm(
        'Продолжить неотправленные задания всех проектов этого сервиса? Запросы OpenAI могут быть платными.',
      )
    )
      return
    for (const el of form.elements) el.disabled = true
    output.textContent = 'Выполняю…'
    try {
      if (!action) {
        display(await api(id, value))
        dirty = false
        output.textContent = 'Настройки сохранены.'
      } else {
        const r = await api(id + action, {})
        output.textContent = r.message || 'Возвращено в очередь — ' + r.count
      }
    } catch (e) {
      output.textContent = e.message
    } finally {
      if (action)
        try {
          display((await api('list')).items.find((x) => x.id === id))
        } catch {
          output.textContent += ' Обновите страницу для получения состояния.'
        }
      for (const el of form.elements) el.disabled = false
    }
  }
  form.onsubmit = (e) => {
    e.preventDefault()
    execute('')
  }
  find('.check').onclick = () => execute('/check')
  find('.resume').onclick = () => execute('/resume')
  display(item)
  document.querySelector('main').append(section)
}
api('list')
  .then(({ items, messages }) => items.forEach((item) => create(item, messages)))
  .catch((e) => {
    document.querySelector('#notice').textContent = e.message
  })
