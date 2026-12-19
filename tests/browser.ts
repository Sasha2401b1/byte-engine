import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { chromium } from 'playwright-core'
import { setup } from './helpers.ts'
import { makeArchive } from './fixture.ts'

test('Chromium: публикация с русским PDF, фильтры, скачивание, импорт и чтение ZIP', async (t) => {
  const ctx = await setup(t, true)
  const base = await ctx.listen()
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'ru-RU' })
  page.setDefaultTimeout(8000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  async function capture(name: string, fullPage = false) {
    for (const width of [360, 390, 1366]) {
      await page.setViewportSize({ width, height: width === 1366 ? 960 : 800 })
      await page.evaluate(() => document.fonts.ready.then(() => true))
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        name + ' ' + width,
      )
      if (process.env.SCREENSHOTS) {
        await mkdir(process.env.SCREENSHOTS, { recursive: true })
        await page.screenshot({
          path: join(process.env.SCREENSHOTS, name + '-' + width + '.png'),
          fullPage,
        })
      }
    }
  }
  const doc = await browser.newPage()
  await doc.setContent(
    '<h1>Тема: Как устроен компьютер</h1><p>Информатика</p><p>7 класс</p><p>Урок № 4</p><p>Дата 19.12.2026</p>',
  )
  const pdf = await doc.pdf()
  await doc.close()
  await page.goto(base + '/admin2401')
  await capture('login')
  await page.fill('[name=login]', ctx.owner.login)
  await page.fill('[name=password]', ctx.owner.password)
  await page.click('#login button')
  await page.waitForSelector('#count:not(:empty)')
  await page.click('#add')
  await page.setInputFiles('#upload', { name: 'Урок.pdf', mimeType: 'application/pdf', buffer: pdf })
  await page.waitForSelector('#open')
  for (const [key, value] of Object.entries({
    title: 'Как устроен компьютер',
    subject: 'it',
    grade: '7',
    lesson: '4',
    date: '2026-12-19',
  }))
    assert.equal(await page.inputValue('[name=' + key + ']'), value)
  await page.selectOption('[name=kind]', 'n')
  await page.fill('[name=language]', 'ru')
  await page.fill(
    'textarea',
    'Узнаем, как работают процессор, память и устройства ввода. Соберём схему компьютера и проследим путь данных.',
  )
  await page.locator('textarea').blur()
  await page.click('#addLesson')
  await page.selectOption('[data-key=grade]', '8')
  await page.fill('[data-key=section]', 'Б')
  await page.setInputFiles('#extra', { name: 'Пример.pdf', mimeType: 'application/pdf', buffer: pdf })
  await page.waitForSelector('#links .tools:nth-child(2)')
  await capture('editor', true)
  await page.click('#review')
  assert.match(await page.innerText('#summary'), /Пример.pdf/)
  await page.click('#dismiss')
  await page.click('#draft')
  await page.click('.row button')
  await page.click('#publish')
  await page.waitForSelector('.live')
  await capture('list')
  await page.click('#comics')
  await page.click('#add')
  await page.setInputFiles('#upload', {
    name: 'Орбита.zip',
    mimeType: 'application/zip',
    buffer: await makeArchive(),
  })
  await page.waitForSelector('#open')
  const tab = page.waitForEvent('popup')
  await page.click('#open')
  const preview = await tab
  await preview.waitForSelector('.sheet:not([hidden]) img:nth-child(12)')
  await preview.close()
  await page.fill('[name=title]', 'Орбита · Тестовый выпуск')
  await page.selectOption('[name=subject]', 'it')
  await page.selectOption('[name=grade]', '6')
  await page.fill('[name=language]', 'ru')
  await page.fill('textarea', 'Две страницы для проверки читалки.')
  await page.click('#publish')
  await page.waitForSelector('.live')
  await capture('comics')
  await ctx.request('/')
  await ctx.db.query(
    "INSERT INTO accounts(login,status) VALUES('demo-7','active'); INSERT INTO memberships SELECT id,1,'Student' FROM accounts WHERE login='demo-7'",
  )
  for (const [tab, selector] of Object.entries({
    home: '#overview',
    users: '#records article',
    rights: '#records article',
    stats: '#report table',
    events: '#account article',
    security: '#factor',
    settings: '#site',
  })) {
    await page.click('#sections [data-tab=' + tab + ']')
    await page.waitForSelector(selector)
    await capture(tab, true)
    if (tab === 'users') {
      await page.click('#account details:nth-child(2) summary')
      await page.fill('#batch textarea', 'login,group\nclass7,7А')
      await page.click('[value=preview]')
      await page.waitForSelector('#result:visible')
      await capture('csv', true)
    }
  }
  await page.selectOption('#site select', 'off')
  await page.check('[name=registration]')
  await page.click('#site button.primary')
  await page.waitForSelector('#message:not(:empty)')
  const guest = await browser.newPage()
  assert.equal((await guest.goto(base + '/'))?.status(), 503)
  for (const width of [360, 390, 1366]) {
    await guest.setViewportSize({ width, height: 800 })
    assert.ok(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (process.env.SCREENSHOTS)
      await guest.screenshot({ path: join(process.env.SCREENSHOTS, 'maintenance-' + width + '.png') })
  }
  await guest.close()
  await page.selectOption('#site select', 'on')
  await page.click('#site button.primary')
  await page.waitForSelector('#message:not(:empty)')
  await page.click('#logout')
  await page.waitForURL('**/admin2401/login')
  await page.click('#signup summary')
  await capture('registration', true)
  await page.goto(base + '/')
  await capture('catalog', true)
  await page.click('.grade[data-grade="7"]')
  assert.equal(await page.locator('.card:visible').count(), 1)
  await page.click('[data-course="it"]')
  await page.fill('#q', 'компьютер')
  await page.press('#q', 'Enter')
  await page.waitForSelector('.card[data-kind=n]:visible')
  await page.click('.card[data-kind=n] .save')
  await page.reload()
  await page.waitForSelector('.card[data-kind=n] [aria-pressed=true]')
  const download = page.waitForEvent('download')
  await page.click('.card[data-kind=n] .bz-pdf')
  assert.deepEqual(await buffer(await (await download).createReadStream()), pdf)
  await page.goto(base + '/?section=comics#materials')
  await page.click('.card .read')
  await page.waitForSelector('.sheet:not([hidden]) img:nth-child(12)')
  await page.click('#save')
  await page.click('#forward')
  await page.waitForSelector('[data-page="2"] img:nth-child(12)')
  await page.click('#bigger')
  assert.equal(await page.innerText('#size'), '125%')
  await page.goto(base + '/')
  await page.goto(base + '/?saved=1#materials')
  assert.equal(await page.locator('.card:visible').count(), 2)
  await page.click('.card[data-kind=c] h3 a')
  await page.waitForSelector('[data-page="2"] img:nth-child(12)')
  assert.equal(await page.getAttribute('#save', 'aria-pressed'), 'true')
  await capture('reader')
  assert.deepEqual(errors, [])
})
