function el(tag, text = '', cls = '') {
  const e = document.createElement(tag)
  e.className = cls
  e.textContent = text
  return e
}
function btn(label, fn) {
  const b = el('button', label)
  b.type = 'button'
  b.onclick = fn
  return b
}
function field(name, value, fn, type = 'text') {
  const l = el('label', name),
    e = el(type === 'area' ? 'textarea' : 'input')
  if (type === 'area') e.rows = 3
  else e.type = type
  if (type === 'number') {
    e.min = '0'
    e.step = 'any'
  }
  if (type === 'checkbox') e.checked = value
  else e.value = value ?? ''
  e.oninput = () => fn(type === 'checkbox' ? e.checked : type === 'number' ? Number(e.value) : e.value)
  l.append(e)
  return l
}

function rates(data) {
  const prices = el('details')
  prices.append(
    el('summary', 'Тарифы в USD'),
    el(
      'p',
      'Ключ для чата — имя модели. Для рисунка — модель/качество/размер, например gpt-image-1/medium/1536x1024. При фиксированной цене за рисунок поставьте 0 за выходные токены.',
    ),
  )
  data.tariffs ??= []
  function addRate(r) {
    const row = el('article')
    row.append(
      field('Ключ', r.key, (v) => (r.key = v)),
      field('Миллион входных токенов', r.input, (v) => (r.input = v), 'number'),
      field('Миллион выходных токенов', r.output, (v) => (r.output = v), 'number'),
      field('За входное изображение', r.picture, (v) => (r.picture = v), 'number'),
      field('Фиксированная часть', r.fixed, (v) => (r.fixed = v), 'number'),
      btn('Убрать тариф', () => {
        data.tariffs = data.tariffs.filter((x) => x !== r)
        row.remove()
      }),
    )
    prices.append(row)
  }
  for (const r of data.tariffs) addRate(r)
  prices.append(
    btn('Добавить тариф', () => {
      const r = { key: '', input: 0, output: 0, picture: 0, fixed: 0 }
      data.tariffs.push(r)
      addRate(r)
    }),
  )
  $('rates').replaceChildren(prices)
}
const $ = (id) => document.getElementById(id)
const form = $('options'),
  control = (name) => form.elements.namedItem(name)
const base = document.querySelector('[name=base]').content + '/studio/'
const csrf = document.querySelector('[name=csrf]').content
async function api(path, body) {
  const res = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'x-csrf-token': csrf, 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  })
  const result = await res.json()
  if (!res.ok) throw Error(result.error || 'Ошибка запроса')
  return result
}
function choices(name, items, value) {
  const select = control(name)
  select.replaceChildren(new Option('Не выбрана', ''))
  if (value && !items.includes(value)) select.add(new Option(value + ' · сохранено', value))
  for (const item of items) select.add(new Option(item, item))
  select.value = value
}
async function load() {
  const { keyPresent, settings: data, stats } = await api('openai/config')
  const state = () => {
    $('key').textContent =
      (keyPresent ? 'Ключ задан на сервере' : 'Ключ не установлен') +
      ' · ' +
      (data.enabled ? 'Генерация разрешена' : 'Генерация выключена')
    $('disable').disabled = !data.enabled
  }
  state()
  $('check').disabled = !keyPresent
  control('enabled').disabled = !keyPresent
  control('enabled').checked = data.enabled
  for (const k of ['chatModel', 'imageModel']) choices(k, [], data[k])
  for (const k of ['size', 'quality']) control(k).value = data[k]
  for (const [k, name] of Object.entries({ run: 'На запрос', issue: 'На выпуск', month: 'На месяц' }))
    $('limits').append(field(name, data[k], (v) => (data[k] = v), 'number'))
  rates(data)
  form.hidden = false
  if (!stats.length) $('stats').textContent = 'Платных запросов пока нет.'
  for (const r of stats)
    $('stats').append(
      el(
        'article',
        r.month +
          ' · запросов ' +
          r.requests +
          ' · резерв $' +
          r.reserved +
          '\nПо известным данным ' +
          (r.calculated == null ? 'нет оценки' : '$' + r.calculated) +
          ' · учтено ' +
          r.known +
          ' · требуют сверки ' +
          r.uncertain,
      ),
    )
  $('check').onclick = async () => {
    $('check').disabled = true
    $('connection').textContent = 'Запрашиваю список моделей…'
    try {
      const result = await api('models')
      choices('chatModel', result.chat, control('chatModel').value)
      choices('imageModel', result.image, control('imageModel').value)
      $('connection').textContent =
        'Подключение работает. Моделей для чата — ' +
        result.chat.length +
        ', для рисунков — ' +
        result.image.length +
        '. Проверьте возможности модели перед запуском.'
    } catch (e) {
      $('connection').textContent = e.message
    } finally {
      $('check').disabled = false
    }
  }
  $('disable').onclick = async () => {
    if (
      !confirm(
        'Отключить генерацию и остановить очередь OpenAI? Уже отправленные запросы могут быть оплачены.',
      )
    )
      return
    try {
      await api('openai/disable', {})
      location.reload()
    } catch (e) {
      $('connection').textContent = e.message
    }
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    const submit = form.querySelector('[type=submit]')
    submit.disabled = true
    try {
      const payload = { ...data, enabled: control('enabled').checked }
      for (const k of ['chatModel', 'imageModel', 'quality', 'size']) payload[k] = control(k).value
      Object.assign(data, await api('openai/config', payload))
      state()
      $('saved').textContent = 'Сохранено. Обновите ранее открытые вкладки студии.'
    } catch (e) {
      $('saved').textContent = e.message
    } finally {
      submit.disabled = false
    }
  }
}
load().catch((e) => ($('key').textContent = e.message))
