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
