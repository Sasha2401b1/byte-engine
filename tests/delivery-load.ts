import test from 'node:test'
import assert from 'node:assert/strict'
import { school } from './delivery-school.ts'
test('Параллельная сдача и сверка PostgreSQL', { timeout: 600000 }, async (t) => {
  const { ctx, post, assign, target } = await school(t)
  for (const n of [30, 60, 100]) {
    const [delivery] = await assign([
      { ...target, students: Array.from({ length: n }, (_, i) => i + 5) },
    ])
    const seats = (await ctx.db.query('SELECT id,student FROM candidates WHERE delivery=$1', [delivery]))
      .rows
    const timings: number[] = []
    const cpu = process.cpuUsage(),
      start = performance.now()
    let reports = 0,
      rss = 0,
      connections = 0,
      failures = 0
    const monitoring = setInterval(async () => {
      rss = Math.max(rss, process.memoryUsage().rss)
      connections = Math.max(connections, ctx.db.totalCount)
    }, 50)
    let done = false
    const watch = (async () => {
      while (!done) {
        await post(2, 'report', { delivery })
        reports++
        await new Promise((r) => setTimeout(r, 500))
      }
    })()
    try {
      await Promise.all(
        seats.map(async (s) => {
          const call = async (op: string, payload: object) => {
            const before = performance.now()
            try {
              return await post(s.student, op, { seat: s.id, ...payload })
            } catch (e) {
              failures++
              throw e
            } finally {
              timings.push(performance.now() - before)
            }
          }
          const { id: attempt, questions } = await call('start', { ordinal: 1 })
          assert.equal(questions.length, 20)
          for (let i = 0; i < 20; i++)
            await call('save', { attempt, version: i, position: i, answer: { value: ['1'] } })
          await call('submit', { attempt, version: 20 })
        }),
      )
    } finally {
      done = true
      clearInterval(monitoring)
      await watch
    }
    const usage = process.cpuUsage(cpu)
    const {
      rows: [r],
    } = await ctx.db.query(
      `SELECT count(*)::int attempts,count(distinct candidate)::int students,sum((SELECT count(*) FROM jsonb_object_keys(answers)))::int answers,count(*) FILTER(WHERE result->>'points'='20' AND finished IS NOT NULL AND t.version=20)::int correct FROM attempts t JOIN candidates s ON s.id=t.candidate WHERE s.delivery=$1`,
      [delivery],
    )
    timings.sort((a, b) => a - b)
    const pct = (p: number) => Math.round(timings[Math.floor(p * timings.length)])
    console.log({
      n,
      ms: Math.round(performance.now() - start),
      cpuMs: Math.round((usage.user + usage.system) / 1000),
      rssMiB: Math.round(rss / 1048576),
      connections,
      reports,
      p50: pct(0.5),
      p95: pct(0.95),
      p99: pct(0.99),
      failures,
      ...r,
    })
    assert.deepEqual(r, { attempts: n, students: n, answers: n * 20, correct: n })
  }
})
