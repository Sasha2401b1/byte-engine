import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ejs from 'ejs'
import { z } from 'zod'
export class Views {
  root: string
  title: string
  constructor(theme: string) {
    this.root = resolve('themes', theme)
    const manifest = z
      .object({ name: z.string(), version: z.literal(1) })
      .parse(JSON.parse(readFileSync(resolve(this.root, 'theme.json'), 'utf8')))
    this.title = manifest.name
  }
  render(name: string, data: object) {
    const override = resolve(this.root, name + '.ejs')
    const path = existsSync(override) ? override : resolve('src/publishing/views', name + '.ejs')
    return ejs.renderFile(
      path,
      { ...data, theme: this.title },
      { cache: process.env.NODE_ENV === 'production' },
    )
  }
}
