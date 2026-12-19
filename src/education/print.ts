import { z } from 'zod'
import ejs from 'ejs'
import { chromium } from 'playwright-core'
import type { Pool } from 'pg'
import type { Actor } from '../auth/access.ts'
import { transaction } from '../core/database.ts'
import { Problem } from '../core/config.ts'
import { editable, id } from './school.ts'
import type { Lesson } from './plans.ts'

const margin = z.coerce.number().int().min(10).max(35)
const options = z.object({
  loads: z.array(id).min(1).max(4),
  teacher: z.string().trim().max(150),
  dates: z.boolean(),
  landscape: z.boolean(),
  format: z.enum(['html', 'pdf']),
  left: margin,
  right: margin,
  top: margin,
  bottom: margin,
})
let busy = false
export async function printPlan(db: Pool, a: Actor, input: unknown) {
  const d = options.parse(input)
  const entries = await transaction(db, async (c) => {
    const plans = []
    for (const load of [...new Set(d.loads)].sort((a, b) => a - b)) {
      const p = await editable(c, a, load, false)
      if (
        plans.length &&
        (plans[0].yearId !== p.year || plans[0].grade !== p.grade || plans[0].subjectId !== p.subject)
      )
        throw new Problem(400, 'Выберите один год, предмет и параллель')
      plans.push({
        yearId: p.year,
        grade: p.grade,
        subjectId: p.subject,
        year: p.school,
        subject: p.name,
        label: [p.label, p.subgroup].filter(Boolean).join(' '),
        hours: p.lessons.reduce((s: number, r: Lesson) => s + r.hours, 0),
        rows: new Map<number, Lesson>(p.lessons.map((r: Lesson) => [r.number, r])),
      })
    }
    return plans
  })
  const numbers = [...new Set(entries.flatMap((e) => [...e.rows.keys()]))].sort((a, b) => a - b)
  const html = await ejs.renderFile('themes/education/print.ejs', { d, entries, numbers })
  if (d.format === 'html') return html
  return renderPDF(html)
}
export async function renderPDF(html: string) {
  if (busy) throw new Problem(429, 'Формируется другой PDF. Повторите через минуту')
  busy = true
  try {
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
      chromiumSandbox: process.env.NODE_ENV !== 'test',
      timeout: 12000,
    })
    try {
      const page = await browser.newPage({ javaScriptEnabled: false, offline: true })
      await page.route('**/*', (r) => r.abort())
      await page.setContent(html, { timeout: 10000 })
      const deadline = setTimeout(() => void browser.close().catch(() => {}), 20000)
      try {
        return await page.pdf({ preferCSSPageSize: true })
      } finally {
        clearTimeout(deadline)
      }
    } finally {
      await browser.close()
    }
  } catch {
    throw new Problem(503, 'PDF недоступен. Проверьте Chromium или используйте печать браузера')
  } finally {
    busy = false
  }
}
