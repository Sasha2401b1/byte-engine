import { resolve, isAbsolute } from 'node:path'
import { z } from 'zod'
export function settings() {
  const storage = z.string().refine(isAbsolute).parse(process.env.BYTE_STORAGE)
  if (resolve(storage).startsWith(process.cwd() + '/') || resolve(storage) === process.cwd())
    throw Error('Хранилище должно быть за пределами проекта')
  return {
    storage,
    education: process.env.BYTE_EDUCATION !== '0',
    base: z
      .string()
      .regex(/^\/[a-z][a-z0-9_-]{2,47}$/)
      .refine(
        (s) =>
          ![
            '/admin',
            '/login',
            '/cabinet',
            '/panel',
            '/assets',
            '/collection',
            '/attachment',
            '/comics',
            '/lessons',
            '/materials',
            '/comics-reader',
            '/fonts',
          ].includes(s),
      )
      .parse(process.env.ADMIN_PATH ?? '/admin2401'),
    port: z.coerce
      .number()
      .int()
      .min(1)
      .max(65535)
      .parse(process.env.PORT ?? 3100),
    theme: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .parse(process.env.BYTE_THEME ?? 'byte-znaniy'),
    legacy: process.env.LEGACY_ROOT ? resolve(process.env.LEGACY_ROOT) : undefined,
    secure: process.env.NODE_ENV === 'production' || process.env.SECURE_COOKIE === '1',
    log: process.env.NODE_ENV !== 'test',
  }
}
export type Settings = ReturnType<typeof settings>
export class Problem extends Error {
  statusCode: number
  constructor(code: number, message: string) {
    super(message)
    this.statusCode = code
  }
}
