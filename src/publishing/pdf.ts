import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Problem } from '../core/config.ts'
const run = promisify(execFile)
const options = { timeout: 12000, maxBuffer: 512 * 1024, env: { PATH: process.env.PATH, LC_ALL: 'C' } }
export const PDF_LIMIT = 20 * 1024 * 1024
export function suggest(text: string) {
  const lines = text
    .split(/[\r\n\f]+/)
    .map((x) => x.trim().replace(/\s+/g, ' '))
    .filter((x) => /[\p{L}]{2}/u.test(x))
  const first = lines.slice(0, 12).join('\n')
  const date = first.match(/\b(\d{2})[./](\d{2})[./](\d{4})\b/)
  const title = first.match(/^(?:тема(?: урока)?)[ :–—-]+(.+)$/im)?.[1]?.trim()
  const grade = first.match(/\b(1[01]|[5-9])\s*(?:-?й\s+)?класс/i)?.[1]
  const lesson = first.match(/урок\s*(?:№|#)?\s*(\d{1,4})/i)?.[1]
  const subject = /информатика/iu.test(first)
    ? 'it'
    : /индивидуальный проект/iu.test(first)
      ? 'project'
      : /труд \(технология\)|^технология$/im.test(first)
        ? 'tech'
        : undefined
  return {
    description: lines.slice(0, 5).join('\n').slice(0, 1000),
    title: title?.slice(0, 200),
    grade,
    lesson,
    subject,
    date: date ? [date[3], date[2], date[1]].join('-') : undefined,
  }
}
export async function inspectPdf(path: string, data: Buffer) {
  if (
    !data.subarray(0, 8).toString().startsWith('%PDF-') ||
    !data.subarray(-1024).toString('latin1').trimEnd().endsWith('%%EOF')
  )
    throw new Problem(400, 'Ожидается целый PDF-файл')
  try {
    const { stdout } = await run('pdfinfo', [path], options)
    const pages = Number(stdout.match(/^Pages:\s+(\d+)/m)?.[1])
    if (!pages || /^Encrypted:\s+yes/m.test(stdout)) throw Error()
    const result = await run(
      'pdftotext',
      ['-f', '1', '-l', '2', '-layout', '-enc', 'UTF-8', path, '-'],
      options,
    )
    return { pages, suggestions: suggest(result.stdout) }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT')
      throw new Problem(503, 'Установите инструменты Poppler')
    throw new Problem(400, 'Не удалось прочитать PDF. Проверьте файл и защиту паролем')
  }
}
