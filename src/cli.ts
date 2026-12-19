import { rotate, prune } from './users/maintenance.ts'
import { connect, migrate } from './core/database.ts'
import { createOwner } from './auth/password.ts'
import { text } from 'node:stream/consumers'
const db = connect()
try {
  if (process.argv[2] === 'migrate') await migrate(db)
  else if (process.argv[2] === 'rotate') await rotate(db)
  else if (process.argv[2] === 'prune') await prune(db, Number(process.argv[3]))
  else if (process.argv[2] === 'maintenance' && ['on', 'off'].includes(process.argv[3])) {
    await db.query(
      "WITH changed AS (UPDATE sites SET maintenance=$1 WHERE id=1 RETURNING maintenance) INSERT INTO events(action) SELECT CASE WHEN maintenance THEN 'CLI: закрытие' ELSE 'CLI: открытие' END FROM changed",
      [process.argv[3] === 'on'],
    )
  } else if (process.argv[2] === 'admin') {
    if (process.stdin.isTTY || !process.argv[3])
      throw Error('Передайте логин аргументом, пароль через stdin')
    await createOwner(db, process.argv[3], (await text(process.stdin)).replace(/\r?\n$/, ''))
  } else throw Error('Неизвестная команда')
  console.log('Готово')
} catch (error) {
  console.error(
    'Ошибка. Проверьте подключение, миграции и параметры операции.',
    (error as { code?: string }).code ?? '',
  )
  process.exitCode = 1
} finally {
  await db.end()
}
