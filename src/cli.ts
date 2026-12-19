import { connect, migrate } from './core/database.ts'
import { createOwner } from './auth/password.ts'
import { text } from 'node:stream/consumers'
const db = connect()
try {
  if (process.argv[2] === 'migrate') await migrate(db)
  else if (process.argv[2] === 'admin') {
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
