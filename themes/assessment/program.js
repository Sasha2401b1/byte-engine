function programEditor(node, q, redraw) {
  const p = (q.program ??= {
    input: '',
    output: '',
    seconds: 2,
    memory: 128,
    compare: 'tokens',
    partial: false,
    languages: [{ name: ctx.profiles[0], starter: '' }],
    tests: [],
    approved: false,
  })
  const approval = field('Утверждаю эту редакцию тестов', p, 'approved', 'checkbox')
  function reset() {
    p.approved = false
    approval.querySelector('input').checked = false
    changed()
  }
  const draw = () => {
    reset()
    redraw()
  }
  const panel = el('section')
  panel.addEventListener('input', reset)
  panel.append(
    grid(
      field('Формат ввода', p, 'input', 'area'),
      field('Формат вывода', p, 'output', 'area'),
      field('Время, с', p, 'seconds', 'number'),
      field('Память, МБ', p, 'memory', 'number'),
      field('Сравнение', p, 'compare', { tokens: 'По токенам', exact: 'Точное' }),
      field('По доле весов', p, 'partial', 'checkbox'),
    ),
  )
  for (const name of ctx.profiles) {
    const l = p.languages.find((l) => l.name === name)
    panel.append(
      field(name, { yes: !!l }, 'yes', 'checkbox', (v) => {
        if (v) p.languages.push({ name, starter: '' })
        else p.languages = p.languages.filter((x) => x !== l)
        draw()
      }),
    )
    if (l) panel.append(field('Начальный текст · ' + name, l, 'starter', 'area'))
  }
  panel.append(field('Закрытый эталон без запуска', p, 'reference', 'area'))
  const preview = el('div'),
    paste = { text: '' },
    g = p.generator
      ? { ...p.generator }
      : {
          kind: 'numbers',
          min: -100,
          max: 100,
          length: 2,
          low: 0,
          seed: 1,
          count: 10,
          alphabet: 'abc',
          edges: true,
          separator: ' ',
        }
  const batch = { weight: 1, open: false }
  const csv = (tests) => request(tests, '/samples', 'tests.csv')
  function show(rows, result) {
    preview.replaceChildren(el('h3', 'Проверка перед добавлением · ' + rows.length))
    if (result?.missing)
      preview.append(
        el('p', 'Не хватает уникальных входов · ' + result.missing + '. Измените ограничения.'),
      )
    rows.forEach((t, i) =>
      preview.append(el('pre', i + 1 + '. ' + t.input + ' → ' + (t.output ?? 'нет ответа'))),
    )
    preview.append(
      button('Применить набор', () => {
        if (result) {
          p.generator = result.generator
          p.tests = p.tests.filter((t) => t.pin || t.source !== 'generator')
        }
        p.tests.push(...rows)
        draw()
      }),
    )
  }
  const imported = async (text, tsv) => show(await api('samples', { text, tsv }))
  const generator = details(
    'Генератор входов',
    grid(
      field('Шаблон', g, 'kind', {
        numbers: 'Целые числа',
        sequence: 'Длина и последовательность',
        string: 'Строка',
      }),
      ...Object.entries({
        min: 'От',
        max: 'До',
        low: 'Мин. длина',
        length: 'Длина / число полей',
        seed: 'Начальное число',
        count: 'Тестов',
      }).map(([k, t]) => field(t, g, k, 'number')),
      field('Алфавит', g, 'alphabet'),
      field('Разделитель', g, 'separator', { ' ': 'Пробел', ',': 'Запятая', '\n': 'Новая строка' }),
    ),
    grid(
      field('Граничные случаи', g, 'edges', 'checkbox'),
      field('Второе число не ноль', g, 'nonzero', 'checkbox'),
      field('Без повторов', g, 'unique', 'checkbox'),
      field('Сортировать', g, 'ordered', 'checkbox'),
    ),
    button('Предложить входы', async () => {
      const r = await api('generate', { settings: g })
      show(r.tests, r)
    }),
  )
  const info = el('p')
  function count() {
    const n = p.tests.filter((t) => t.open).length
    info.textContent =
      'Открытых · ' +
      n +
      ' / скрытых · ' +
      (p.tests.length - n) +
      ' / сумма весов · ' +
      p.tests.reduce((s, t) => s + t.weight, 0) +
      ' / нет ответа или устарел · ' +
      p.tests.filter((t) => t.output == null || t.stale).length
  }
  panel.addEventListener('input', count)
  count()
  panel.append(
    el('h2', 'Тесты'),
    info,
    details(
      'Таблица и CSV',
      field('Вставьте строки с табуляцией', paste, 'text', 'area'),
      bar(
        button('Проверить строки', () => imported(paste.text, true)),
        button('Образец CSV', () => csv([['2 3', '5', 'открытый', '1']])),
        button('Экспорт тестов', () => {
          if (p.tests.some((t) => t.output == null || t.stale))
            throw Error('Заполните актуальные ответы')
          return csv(
            p.tests.map((t) => [t.input, t.output, t.open ? 'открытый' : 'скрытый', String(t.weight)]),
          )
        }),
      ),
      file('.csv', async (f) => imported(await f.text(), false)),
    ),
    generator,
    preview,
    details(
      'Изменить все тесты',
      grid(field('Открытые', batch, 'open', 'checkbox'), field('Вес', batch, 'weight', 'number')),
      button('Применить ко всем', () => {
        p.tests.forEach((t) => Object.assign(t, batch))
        draw()
      }),
    ),
  )
  p.tests.forEach((t, i) => {
    const wrap = el('article'),
      note = el('small')
    const stale = () =>
      (note.textContent = t.stale
        ? 'Ввод изменён. Обновите ответ'
        : t.output === null
          ? 'Нужен ответ'
          : 'Ответ задан')
    stale()
    wrap.append(
      el(
        'b',
        'Тест ' +
          (i + 1) +
          ' · ' +
          { generator: 'генератор', manual: 'вручную', table: 'таблица' }[t.source],
      ),
      grid(
        field('Ввод', t, 'input', 'area', () => {
          t.stale = true
          stale()
        }),
        field('Ожидаемый вывод', t, 'output', 'area', () => {
          t.stale = false
          stale()
        }),
      ),
      note,
      grid(
        field('Открытый', t, 'open', 'checkbox'),
        field('Закрепить', t, 'pin', 'checkbox'),
        field('Вес', t, 'weight', 'number'),
        field('Заметка', t, 'note'),
      ),
      bar(
        button('Пустой вывод', () => {
          t.output = ''
          t.stale = false
          draw()
        }),
        button('Повторить строку', () => {
          p.tests.splice(i + 1, 0, { ...t })
          draw()
        }),
        arrange(p.tests, i, draw),
      ),
    )
    panel.append(wrap)
  })
  panel.append(
    button('+ Тест', () => {
      p.tests.push({ input: '', output: null, open: false, source: 'manual', weight: 1 })
      draw()
    }),
  )
  node.append(panel, approval, field('Ручная проверка без запуска', p, 'manual', 'checkbox'))
}
