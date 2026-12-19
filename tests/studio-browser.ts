import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import { setup } from './helpers.ts'
test('Владелец начинает на телефоне и продолжает с ноутбука', async (t) => {
  const ctx = await setup(t, true),
    base = await ctx.listen()
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' })
  t.after(() => browser.close())
  const errors: string[] = []
  async function device(width: number) {
    const p = await browser.newPage({
      locale: 'ru-RU',
      hasTouch: width < 600,
      isMobile: width < 600,
      viewport: { width, height: 900 },
    })
    p.setDefaultTimeout(6000)
    p.on('pageerror', (e) => {
      errors.push(e.message)
      console.log(e.message)
    })
    p.on('response', (r) => {
      if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
    })
    await p.goto(base + '/admin2401')
    await p.fill('[name=login]', ctx.owner.login)
    await p.fill('[name=password]', ctx.owner.password)
    await p.click('#login button')
    await p.click('a[href$="/studio"]')
    await p.waitForSelector('#state:text("Сохранено")')
    return p
  }
  const phone = await device(360)
  const png = await sharp(
    Buffer.from(
      '<svg width="1200" height="900" xmlns="http://www.w3.org/2000/svg"><rect width="1200" height="900" fill="#152953"/><circle cx="850" cy="320" r="220" fill="#ffcc78"/><path d="M0 620L380 330L710 650L950 510L1200 790V900H0Z" fill="#367da3"/><path d="M0 760L760 625L1200 840V900H0Z" fill="#143966"/><path d="M255 685L285 315H360L395 685Z" fill="#fff"/><path d="M250 315L320 240L395 315Z" fill="#ef7459"/></svg>',
    ),
  )
    .png()
    .toBuffer()
  const upload = { name: 'Маяк.png', mimeType: 'image/png', buffer: png }
  await phone.setInputFiles('#art', upload)
  await phone.waitForSelector('#thumbs img')
  await phone.tap('[data-tab=refs]')
  await phone.tap('#newRef')
  await phone.fill('#content input[type=text]', 'Лина')
  await phone.setInputFiles('#content input[type=file]', upload)
  await phone.waitForSelector('#content img')
  await phone.click('#content button:text-is("Утвердить")')
  await phone.click('#library button:text-is("Прикрепить")')
  await phone.tap('[data-tab=chat]')
  await phone.fill('#prompt', 'Пусть @Лина найдёт маяк на острове.')
  await phone.click('#send')
  await phone.waitForSelector('#modal[open]')
  await phone.click('#close')
  await phone.tap('[data-tab=page]')
  await phone.click('#layer')
  await phone.fill('#layers textarea', 'Видишь маяк?')
  await phone.waitForTimeout(1100)
  const out = 'docs/screenshots/0.4'
  await mkdir(out, { recursive: true })
  for (const width of [360, 412]) {
    await phone.setViewportSize({ width, height: 900 })
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await phone.screenshot({ path: out + '/studio-' + width + '.png' })
    await phone.tap('[data-tab=chat]')
    await phone.screenshot({ path: out + '/chat-' + width + '.png' })
    await phone.tap('[data-tab=page]')
  }
  await phone.tap('[data-tab=chat]')
  await phone.context().setOffline(true)
  await phone.fill('#prompt', 'Не потерять черновик')
  await phone.setViewportSize({ width: 360, height: 480 })
  await phone.waitForTimeout(300)
  const input = await phone.locator('#prompt').boundingBox()
  assert.ok(input && input.y >= 0 && input.y + input.height <= 480)
  await phone.context().setOffline(false)
  await phone.tap('[data-tab=page]')
  await phone.tap('[data-tab=chat]')
  assert.equal(await phone.inputValue('#prompt'), 'Не потерять черновик')
  await phone.close()
  const laptop = await device(1366)
  await laptop.waitForSelector('#messages article')
  assert.match(await laptop.innerText('#messages'), /Лина/)
  assert.equal(await laptop.inputValue('#layers textarea'), 'Видишь маяк?')
  await laptop.fill('#layers textarea', 'Вижу свет!')
  await laptop.selectOption('#tool', 'box')
  const c = await laptop.locator('#mask').boundingBox()
  await laptop.mouse.move(c!.x + 100, c!.y + 80)
  await laptop.mouse.down()
  await laptop.mouse.move(c!.x + 200, c!.y + 240)
  await laptop.mouse.up()
  await laptop.waitForTimeout(1200)
  await laptop.screenshot({ path: out + '/studio-1366.png' })
  await laptop.click('#undo')
  assert.deepEqual(errors, [])
})

test('Настройки OpenAI на смартфоне без платного запроса', async (t) => {
  const before = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = crypto.randomUUID()
  t.after(() => {
    if (before === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = before
  })
  const http = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, 'https://api.openai.com/v1/models')
    return Response.json({ data: [{ id: 'gpt-test' }, { id: 'gpt-image-test' }] })
  })
  const ctx = await setup(t, true),
    base = await ctx.listen()
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' })
  t.after(() => browser.close())
  const page = await browser.newPage({
    locale: 'ru-RU',
    hasTouch: true,
    isMobile: true,
    viewport: { width: 360, height: 900 },
  })
  page.setDefaultTimeout(5000)
  page.on('pageerror', (e) => console.log(e.message))
  await page.goto(base + '/admin2401')
  await page.fill('[name=login]', ctx.owner.login)
  await page.fill('[name=password]', ctx.owner.password)
  await page.click('#login button')
  await page.click('a[href$="/openai"]')
  await page.tap('#check')
  await page.waitForSelector('#connection:text("Подключение работает")')
  await page.check('[name=enabled]')
  await page.selectOption('[name=chatModel]', 'gpt-test')
  await page.selectOption('[name=imageModel]', 'gpt-image-test')
  await page.selectOption('[name=quality]', 'high')
  await page.selectOption('[name=size]', '1024x1024')
  await page.locator('#limits input').first().fill('0.2')
  await page.tap('button[type=submit]')
  await page.waitForSelector('#saved:text("Сохранено")')
  await page.reload()
  await page.waitForSelector('#key:text("Генерация разрешена")')
  assert.equal(await page.inputValue('[name=quality]'), 'high')
  assert.equal(await page.inputValue('[name=size]'), '1024x1024')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({ path: 'docs/screenshots/0.4/openai-360.png', fullPage: true })
  page.on('dialog', (d) => d.accept())
  await page.tap('#disable')
  await page.waitForSelector('#key:text("Генерация выключена")')
  assert.equal(http.mock.calls.length, 1)
})

test('Проверка сценария на телефоне. Исключение, отмена и явное применение сцены', async (t) => {
  const before = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = crypto.randomUUID()
  t.after(() => {
    if (before === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = before
  })
  const ctx = await setup(t, true)
  const { project } = await import('../src/studio/model.ts')
  const body = project.parse({
    name: 'Дверь',
    series: 'Берег',
    story: 'Тайник',
    number: 4,
    subject: 'it',
    grade: 5,
    script: 'Встреча в башне',
    scriptApproved: true,
    pages: Array.from({ length: 17 }, (_, i) => ({
      id: crypto.randomUUID(),
      approved: true,
      script: i === 16 ? 'Лина открывает дверь ключом.' : '',
    })),
    facts: [
      {
        id: crypto.randomUUID(),
        text: 'Лина потеряла ключ.',
        active: true,
        secret: false,
        scope: 'story',
        from: 3,
        at: new Date().toISOString(),
        source: 'Выпуск 3',
      },
    ],
  })
  await ctx.db.query('INSERT INTO studio_projects(owner_id,body) VALUES(1,$1)', [body])
  await ctx.db.query('INSERT INTO studio_preferences(owner_id,prefs) VALUES(1,$1)', [
    { enabled: true, run: 1, issue: 1, month: 1, chatModel: 'gpt-test' },
  ])
  const http = t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, 'https://api.openai.com/v1/responses')
    const request = JSON.parse(String(options.body))
    assert.equal(request.text.format.strict, true)
    assert.equal(request.store, false)
    const result = {
      findings: [
        {
          target: 2,
          quote: 'Лина открывает дверь ключом.',
          source: 3,
          evidence: 'Лина потеряла ключ.',
          reason: 'Как ключ вернулся к Лине?',
          replacement: 'Лина зовёт на помощь.',
          bridge: 'Лина находит ключ в траве.',
        },
      ],
    }
    return new Response(
      'data: ' +
        JSON.stringify({ type: 'response.output_text.delta', delta: JSON.stringify(result) }) +
        '\n\ndata: ' +
        JSON.stringify({
          type: 'response.completed',
          response: { model: 'gpt-test', usage: { input_tokens: 100, output_tokens: 20 } },
        }) +
        '\n\n',
    )
  })
  const base = await ctx.listen()
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' })
  t.after(() => browser.close())
  const page = await browser.newPage({
    locale: 'ru-RU',
    hasTouch: true,
    isMobile: true,
    viewport: { width: 360, height: 900 },
  })
  page.setDefaultTimeout(7500)
  page.on('pageerror', (e) => console.log(e.message))
  await page.goto(base + '/admin2401')
  await page.fill('[name=login]', ctx.owner.login)
  await page.fill('[name=password]', ctx.owner.password)
  await page.click('#login button')
  await page.click('a[href$="/studio"]')
  await page.waitForSelector('#state:text("Сохранено")')
  await page.tap('[data-tab=issue]')
  await page.tap('#review')
  await page.waitForSelector('#modal[open]')
  assert.equal(http.mock.calls.length, 0)
  const tap = async (text: string) =>
    page.locator('#content').getByRole('button', { name: text, exact: true }).tap()
  await tap('Подтвердить платную проверку')
  await page.tap('#reviewStatus button')
  await page.waitForSelector('#content h2:text("Страница 17")')
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'docs/screenshots/0.4/review-360.png' })
  await tap('Разовое исключение')
  await tap('Вернуть замечание')
  await tap('Исправить текст')
  await tap('Назад к отчёту')
  assert.equal((await ctx.db.query('SELECT rev FROM studio_projects')).rows[0].rev, 1)
  await tap('Добавить сцену')
  await tap('Применить как новую версию')
  await page.waitForSelector('#state:text("Сохранено · 2")')
  const updated = (await ctx.db.query('SELECT body FROM studio_projects')).rows[0].body
  assert.equal(updated.pages[16].script, 'Лина находит ключ в траве.\nЛина открывает дверь ключом.')
  assert.equal(updated.pages[16].approved, false)
  assert.equal(updated.scriptApproved, false)
  assert.deepEqual(updated.facts, body.facts)
  assert.equal(http.mock.calls.length, 1)
})

test('Сетевые подключения на смартфоне. Диагностика, восстановление и независимые параметры', async (t) => {
  const ctx = await setup(t, true),
    base = await ctx.listen()
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' })
  t.after(() => browser.close())
  const old = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = crypto.randomUUID()
  t.after(() => {
    if (old === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = old
  })
  let offline = true
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('googleapis.com')) return Response.json({ name: 'drive' })
    assert.equal(url, 'https://api.openai.com/v1/models')
    if (offline) return Response.json({ error: { code: 'insufficient_quota' } }, { status: 429 })
    return Response.json({ data: [{ id: 'gpt-test' }] })
  })
  const page = await browser.newPage({
    locale: 'ru-RU',
    hasTouch: true,
    isMobile: true,
    viewport: { width: 360, height: 900 },
  })
  page.setDefaultTimeout(6000)
  await page.goto(base + '/admin2401')
  await page.fill('[name=login]', ctx.owner.login)
  await page.fill('[name=password]', ctx.owner.password)
  await page.click('#login button')
  await page.tap('a[href$="/network"]')
  await page.fill('#openai [name=connect]', '9')
  await page.tap('#openai [type=submit]')
  await page.waitForSelector('#openai output:text("сохранены")')
  await page.tap('#openai .check')
  await page.waitForSelector('#openai .state:text("Исчерпаны")')
  await page.tap('#drive .check')
  await page.waitForSelector('#drive .state:text("пройдена")')
  offline = false
  await page.tap('#openai .check')
  await page.waitForSelector('#openai .state:text("пройдена")')
  await page.reload()
  await page.waitForSelector('#openai .state:text("пройдена")')
  assert.equal(await page.inputValue('#openai [name=connect]'), '9')
  assert.equal(await page.inputValue('#drive [name=connect]'), '10')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.tap('#openai summary')
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'docs/screenshots/0.4/network-360.png', fullPage: true })
})
