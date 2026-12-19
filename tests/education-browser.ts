import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { setup } from './helpers.ts'
test('Кабинет · вход, импорт, ручная правка, размеры экрана', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' })
  t.after(() => browser.close())
  const ctx = await setup(t, true)
  await ctx.db
    .query(`INSERT INTO school_years(name,starts,ends,days,zone,state) VALUES('2026–2027','2026-09-01','2027-05-31',5,'Europe/Moscow','active');
 INSERT INTO school_classes(year,grade,letter) VALUES(1,7,'А'),(1,7,'Б');
 INSERT INTO teaching(room,subject,teacher,subgroup,weekly,hours) VALUES(1,'it',1,'',1,34),(2,'it',1,'',1,34)`)
  const base = await ctx.listen()
  const page = await browser.newPage({ locale: 'ru-RU' })
  page.setDefaultTimeout(5000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  async function widths() {
    for (const width of [360, 390, 768, 1366]) {
      await page.setViewportSize({ width, height: 840 })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'Переполнение ' + width + ' ' + page.url(),
      )
    }
  }
  await page.goto(base + '/login')
  await widths()
  await page.fill('[name=login]', ctx.owner.login)
  await page.fill('[name=password]', ctx.owner.password)
  await page.click('#login button')
  await page.waitForURL(base + '/cabinet')
  await page.click('summary:text("Управление обучением")')
  await widths()
  await page.click('a[href="?load=1"]')
  await page.click('summary:text("Импорт КТП")')
  await page.setInputFiles('#file', {
    name: 'plan.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('№;Тема;Часы;7-А план;7-Б план\n1;Системы счисления;1;01.09.2026;02.09.2026'),
  })
  await page.check('[data-target="2"] input')
  await widths()
  await page.click('#preview')
  await page.getByText('Подтвердить изменения').click()
  await page.waitForSelector('[data-edit]')
  await page.click('[data-edit]')
  await widths()
  await page.fill('[name=homework]', 'Пример')
  page.once('dialog', (d) => d.accept())
  await page.reload()
  await page.waitForSelector('#lesson [name=homework]')
  assert.equal(await page.inputValue('#lesson [name=homework]'), 'Пример')
  await page.check('[name=open]')
  await page.click('#lesson .primary')
  await page.waitForSelector('#lessons :text("Пример")')
  await widths()
  const result = await ctx.db.query(
    "SELECT content->0->>'date' AS day FROM plan_versions WHERE revision=1 ORDER BY load",
  )
  assert.deepEqual(
    result.rows.map((r) => r.day),
    ['2026-09-01', '2026-09-02'],
  )
  page.once('dialog', (d) => d.accept())
  await page.getByText('Создать комикс к уроку').click()
  await page.waitForSelector('#meta p:text("Урок КТП №1")', { state: 'attached' })
  const saved = (await ctx.db.query('SELECT body FROM studio_projects')).rows[0].body
  assert.deepEqual(
    [saved.grade, saved.lesson, saved.subject, saved.topic],
    [7, 1, 'it', 'Системы счисления'],
  )
  await ctx.db
    .query(`INSERT INTO accounts(login,status,password_hash) SELECT 'pupil','active',password_hash FROM accounts WHERE id=1;
 INSERT INTO memberships VALUES(2,1,'Student');
 INSERT INTO enrolments(year,room,student) VALUES(1,1,2)`)
  await page.goto(base + '/cabinet')
  await page.click('#logout')
  await page.waitForURL(base + '/login')
  await page.fill('[name=login]', 'pupil')
  await page.fill('[name=password]', ctx.owner.password)
  await page.click('#login button')
  await page.waitForURL(base + '/cabinet')
  await widths()
  assert.doesNotMatch(await page.content(), /admin2401|7-Б/)
  await page.click('a[href="?load=1"]')
  await page.waitForSelector('#lessons :text("Пример")')
  await widths()
  assert.equal(await page.locator('#plan').count(), 0)
  assert.deepEqual(errors, [])
})

test('КТП без сети · зашифрованная копия, повторное открытие и синхронизация', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' })
  t.after(() => browser.close())
  const ctx = await setup(t, true)
  await ctx.db
    .query(`INSERT INTO school_years(name,starts,ends,days,zone,state) VALUES('2026','2026-09-01','2027-05-31',5,'Europe/Moscow','active');
 INSERT INTO school_classes(year,grade,letter) VALUES(1,7,'А');
 INSERT INTO teaching(room,subject,teacher,subgroup,weekly,hours) VALUES(1,'it',1,'',1,34)`)
  const base = await ctx.listen()
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } })
  page.setDefaultTimeout(7500)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  t.after(() => assert.deepEqual(errors, []))
  await page.goto(base + '/login')
  await page.fill('[name=login]', ctx.owner.login)
  await page.fill('[name=password]', ctx.owner.password)
  await page.click('#login button')
  await page.waitForURL(base + '/cabinet')
  await page.click('a[href="?load=1"]')
  await page.click('summary:text("Работа без сети")')
  const password = crypto.randomUUID()
  await page.fill('#localPassword', password)
  await page.fill('#confirmPassword', password)
  await page.click('#prepare button')
  await page.waitForSelector('#copies option', { state: 'attached' })
  await page.context().setOffline(true)
  await page.reload()
  await page.fill('#pass', crypto.randomUUID())
  await page.click('#unlock button')
  await page.waitForSelector('#message:text("Проверьте пароль")')
  async function unlock() {
    await page.fill('#pass', password)
    await page.click('#unlock button')
    await page.waitForSelector('#offlineForm')
  }
  await unlock()
  await page.fill('[name=number]', '1')
  await page.fill('[name=title]', 'Автономный урок')
  await page.waitForSelector('#message:text("Черновик сохранён")')
  await page.reload()
  await unlock()
  assert.equal(await page.inputValue('[name=title]'), 'Автономный урок')
  await page.click('#offlineForm .primary')
  await page.waitForSelector('#message:text("Изменения записаны")')
  await page.reload()
  await unlock()
  assert.equal(await page.inputValue('[name=title]'), 'Автономный урок')
  assert.equal((await ctx.db.query('SELECT FROM plan_versions')).rowCount, 0)
  await page.context().setOffline(false)
  await page.click('#sync')
  await page.waitForSelector('#message:text("Синхронизировано")')
  assert.equal((await ctx.db.query('SELECT FROM plan_versions')).rowCount, 1)
  await page.goto(base + '/cabinet?load=1')
  await page.getByText('№1 · Автономный урок').waitFor()
})
