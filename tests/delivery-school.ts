import { setup } from './helpers.ts'
import type { TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import { digest } from '../src/auth/access.ts'
export async function school(t: TestContext, browser = false) {
  const ctx = await setup(t, browser),
    base = '/cabinet/tests'
  await ctx.db
    .query(`INSERT INTO accounts(login,status) SELECT 'demo'||n,'active' FROM generate_series(2,106)n;
 INSERT INTO memberships SELECT id,1,CASE WHEN id<5 THEN 'Teacher' ELSE 'Student' END FROM accounts WHERE id>1;
 INSERT INTO school_years(name,starts,ends,days,zone,state) VALUES('2026','2026-09-01','2027-05-31',5,'Europe/Moscow','active');
 INSERT INTO school_classes(year,grade,letter) VALUES(1,8,'А'),(1,8,'Б');
 INSERT INTO teaching(room,subject,teacher,subgroup,weekly,hours) VALUES(1,'it',2,'',1,34),(2,'it',2,'',1,34),(1,'tech',2,'',1,34),(1,'project',2,'',1,34);
 INSERT INTO enrolments(year,room,student) SELECT 1,CASE WHEN id>104 THEN 2 ELSE 1 END,id FROM accounts WHERE id>=5;`)
  const keys = Array.from({ length: 105 }, () => randomUUID())
  await ctx.db.query(
    "INSERT INTO sessions(administrator,digest,expires_at) SELECT n+1,k,now()+interval '1 hour' FROM unnest($1::text[]) WITH ORDINALITY AS x(k,n)",
    [keys.map(digest)],
  )
  const headers = (id: number) => ({
    cookie: (browser ? 'byte=' : '__Host-byte=') + keys[id - 2],
    'x-csrf-token': digest('csrf:' + keys[id - 2]),
  })
  const post = async (id: number, op: string, data: object = {}, status = 200) =>
    (await ctx.request(base, 'POST', { op, ...data }, headers(id), status)).json()
  const save = async (data: object, kind = 'question', load = 1, old = {}) =>
    (
      await ctx.request(
        '/cabinet/bank',
        'POST',
        { op: 'save', load, kind, state: 'ready', data, ...old },
        headers(2),
      )
    ).json()
  const questions: { id: number; rev: number; points: number }[] = []
  for (let i = 1; i <= 20; i++)
    questions.push({
      ...(await save({
        title: 'Логика · выражение ' + i,
        level: 1,
        points: 1,
        mode: 'single',
        blocks: [{ tool: 'text', value: 'Чему равно 1 И 0?' }],
        options: ['Ноль', 'Один'],
        answers: ['1'],
        comment: 'SECRET',
      })),
      points: 1,
    })
  const make = async (refs: typeof questions, load = 1) =>
    save(
      {
        title: 'Основы логики',
        mode: 'Контрольная',
        minutes: 45,
        attempts: 1,
        pass: 50,
        scale: [
          { from: 0, grade: '2' },
          { from: 50, grade: '3' },
          { from: 70, grade: '4' },
          { from: 90, grade: '5' },
        ],
        variants: [refs, [...refs].reverse()],
      },
      'work',
      load,
    )
  const work = await make(questions)
  const settings = {
    title: 'Основы логики',
    mode: 'Контрольная',
    minutes: 45,
    attempts: 1,
    visible: ['grade', 'points', 'keys', 'comment'],
  }
  const target = { load: 1, opens: '2025-01-01T10:00', closes: '2035-01-01T12:00' }
  const assign = (targets: object[] = [target], w = work, p: object = settings) =>
    post(2, 'assign', { item: w.id, rev: w.rev, settings: p, targets })
  return { ctx, base, headers, post, save, make, questions, work, settings, target, assign, keys }
}
