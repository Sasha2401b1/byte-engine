import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { school } from './delivery-school.ts'
test('Кабинеты, потеря связи, восстановление и сдача', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' })
  t.after(() => browser.close())
  const { ctx, keys, assign, target } = await school(t, true)
  await assign([{ ...target, students: [5, 6] }])
  const url = await ctx.listen()
  const errors: string[] = []
  async function pageFor(id: number) {
    const p = await browser.newPage({ locale: 'ru-RU', hasTouch: true })
    p.setDefaultTimeout(9000)
    p.on('pageerror', (e) => errors.push(e.message))
    await p.context().addCookies([{ url, name: 'byte', value: keys[id - 2] }])
    await p.goto(url + '/cabinet/tests')
    return p
  }
  async function size(p: Awaited<ReturnType<typeof pageFor>>, name: string) {
    for (const w of [360, 390, 412, 768, 1366])
      for (const [width, height] of [
        [w, 844],
        [844, w],
      ]) {
        await p.setViewportSize({ width, height })
        assert.ok(
          await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          name + ' ' + width,
        )
        if (process.env.DELIVERY_SHOTS && width === w && [390, 1366].includes(w))
          await p.screenshot({ path: 'docs/screenshots/0.7/' + name + '-' + w + '.png' })
      }
  }
  const teacher = await pageFor(2)
  await teacher.getByText('Ведомость', { exact: true }).click()
  await teacher.getByText('demo5', { exact: true }).first().waitFor()
  await size(teacher, 'teacher')
  const student = await pageFor(5)
  student.on('dialog', (d) => d.accept())
  await student.getByText('Начать', { exact: true }).click()
  await student.getByText('Ноль', { exact: true }).tap()
  await student.getByText('Ответ сохранён', { exact: true }).waitFor()
  await size(student, 'student')
  await student.context().setOffline(true)
  await student.getByText('Далее', { exact: true }).click()
  await student.getByText('Один', { exact: true }).tap()
  await student.getByText(/Нет соединения/).waitFor()
  await student.context().setOffline(false)
  await student.reload()
  await student.getByText('Продолжить', { exact: true }).click()
  await student.getByText('Ответ сохранён', { exact: true }).waitFor()
  await student.getByText('Далее', { exact: true }).click()
  assert.ok(await student.locator('input[value="2"]').isChecked())
  await student.getByText('Сдать работу', { exact: true }).click()
  await student.getByText('Работа принята сервером').waitFor()
  assert.deepEqual(errors, [])
})

import sharp from 'sharp'
test('Труд · чертёж, выбор точки касанием и порядок операций', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' })
  t.after(() => browser.close())
  const { ctx, keys, assign, target, save, make, post } = await school(t, true)
  const picture =
    'data:image/png;base64,' +
    (
      await sharp(
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect width="800" height="400" fill="white"/><rect x="200" y="100" width="400" height="200" stroke="black" fill="none"/><circle cx="400" cy="200" r="80" fill="navy"/></svg>',
        ),
      )
        .png()
        .toBuffer()
    ).toString('base64')
  const area = await save(
    {
      title: 'Укажите отверстие',
      mode: 'area',
      level: 1,
      points: 1,
      blocks: [{ tool: 'image', value: picture }],
      box: [0.42, 0.34, 0.58, 0.66],
    },
    'question',
    3,
  )
  const order = await save(
    {
      title: 'Последовательность операций',
      mode: 'order',
      level: 1,
      points: 1,
      options: ['Сверление', 'Разметка'],
      answers: ['2', '1'],
    },
    'question',
    3,
  )
  const w = await make(
    [
      { ...area, points: 1 },
      { ...order, points: 1 },
    ],
    3,
  )
  const [delivery] = await assign([{ ...target, students: [5], load: 3 }], w)
  const url = await ctx.listen()
  const p = await browser.newPage({
    locale: 'ru-RU',
    hasTouch: true,
    viewport: { width: 360, height: 740 },
    deviceScaleFactor: 2,
  })
  p.setDefaultTimeout(6000)
  await p.context().addCookies([{ url, name: 'byte', value: keys[3] }])
  p.on('dialog', (d) => d.accept())
  await p.goto(url + '/cabinet/tests')
  await p.getByText('Начать', { exact: true }).tap()
  await p.locator('figure img').tap()
  await p.getByText('Ответ сохранён', { exact: true }).waitFor()
  await p.getByText('Далее', { exact: true }).tap()
  await p.locator('select').nth(0).selectOption('2')
  await p.locator('select').nth(1).selectOption('1')
  await p.getByText('Ответ сохранён', { exact: true }).waitFor()
  await p.getByText('Сдать работу', { exact: true }).tap()
  await p.getByText('Работа принята сервером').waitFor()
  assert.equal((await post(2, 'report', { delivery })).rows[0].Баллы, 2)
})
test('Преподаватель назначает работу с телефона и выгружает ведомость', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' })
  t.after(() => browser.close())
  const { ctx, keys } = await school(t, true)
  const url = await ctx.listen()
  const p = await browser.newPage({
    locale: 'ru-RU',
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  })
  p.setDefaultTimeout(10000)
  await p.context().addCookies([{ url, name: 'byte', value: keys[0] }])
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url + '/cabinet/tests')
  await p.getByRole('button', { name: 'Назначить работу', exact: true }).tap()
  await p.getByLabel(/8-Б · Информатика/).check()
  await p.getByRole('button', { name: 'Назначить', exact: true }).tap()
  await p.getByText('Ведомость', { exact: true }).tap()
  await p.getByText('Экспорт ведомости', { exact: true }).tap()
  const ready = p.waitForEvent('download')
  await p.getByText('XLSX', { exact: true }).tap()
  assert.equal((await ready).suggestedFilename(), 'results.xlsx')
  assert.deepEqual(errors, [])
})
test('Исходник после обрыва, проверка и публикация с телефона', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' })
  t.after(() => browser.close())
  const { ctx, keys, assign, target, save, make, questions } = await school(t, true)
  const program = await save({
    title: 'Сумма',
    mode: 'programming',
    points: 1,
    level: 1,
    program: {
      manual: true,
      approved: false,
      seconds: 1,
      memory: 128,
      compare: 'exact',
      partial: false,
      languages: [
        { name: 'Python 3.12', starter: '' },
        { name: 'JavaScript', starter: '' },
      ],
      input: 'a b',
      output: 's',
      reference: 'SECRET',
      tests: [],
    },
  })
  const w = await make([questions[0], { ...program, points: 1 }])
  await assign([{ ...target, students: [5] }], w)
  const url = await ctx.listen()
  const devices = async (id: number) => {
    const page = await browser.newPage({
      locale: 'ru-RU',
      hasTouch: true,
      viewport: { width: 390, height: 844 },
    })
    page.setDefaultTimeout(9000)
    page.on('dialog', (d) => d.accept())
    await page.context().addCookies([{ url, name: 'byte', value: keys[id - 2] }])
    await page.goto(url + '/cabinet/tests')
    return page
  }
  const p = await devices(5)
  const tap = (name: string) => p.getByText(name, { exact: true }).tap()
  await tap('Начать')
  await tap('Ноль')
  await p.getByText('Ответ сохранён', { exact: true }).waitFor()
  await tap('Далее')
  await p.context().setOffline(true)
  await p.getByLabel('Язык').selectOption('JavaScript')
  const source = '  // ответ\n    a + b'
  await p.locator('textarea').fill(source)
  await p.getByText(/Нет соединения/).waitFor()
  await p.context().setOffline(false)
  await p.reload()
  await tap('Продолжить')
  await tap('Далее')
  await p.getByText('Ответ сохранён', { exact: true }).waitFor()
  assert.equal(await p.locator('textarea').inputValue(), source)
  assert.equal(await p.getByLabel('Язык').inputValue(), 'JavaScript')
  assert.doesNotMatch(await p.content(), /SECRET/)
  await tap('Сдать работу')
  await p.getByText('Работа принята сервером').waitFor()
  const teacher = await devices(2)
  const click = (name: string) => teacher.getByText(name, { exact: true }).tap()
  await click('Ведомость')
  await teacher.getByRole('button', { name: 'Проверить', exact: true }).tap()
  await teacher.getByLabel('Баллы из 1').last().fill('1')
  await teacher.getByLabel('Комментарий ученику').last().fill('Решение принято')
  await teacher.getByText('Сохранить и далее', { exact: true }).last().tap()
  await teacher.getByText('Сохранено', { exact: true }).waitFor()
  await click('← Ведомость')
  await Promise.all([
    teacher.waitForResponse(
      (r) => r.url().endsWith('/cabinet/tests') && r.request().postData()?.includes('"report"') === true,
    ),
    click('Опубликовать'),
  ])
  await tap('К списку')
  await p.getByText('Результат', { exact: true }).waitFor()
  assert.doesNotMatch(await p.content(), /SECRET/)
  assert.match(await p.content(), /Решение принято/)
})
