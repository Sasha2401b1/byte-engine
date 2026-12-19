import type { Card } from '../publishing/model.ts'
type Templates = {
  maintenance: { message: string }
  login: { csrf: string; registration: boolean }
  'school-login': { csrf: string }
  panel: {
    education: boolean
    subjects: { id: string; name: string }[]
    csrf: string
    publish: boolean
    owner: boolean
  }
  studio: { csrf: string }
  openai: { csrf: string }
  network: { csrf: string }
  catalog: { education: boolean; cards: Card[]; original: string; legacy: boolean }
  comic: {
    id: string
    title: string
    pages: { number: number; width: number; height: number }[]
    lesson: boolean
    preview: boolean
    prefix: string
  }
}
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ejs from 'ejs'
import { z } from 'zod'
export class Views {
  root: string
  title: string
  base: string
  constructor(theme: string, base = '') {
    this.base = base
    this.root = resolve('themes', theme)
    const manifest = z
      .object({ name: z.string(), version: z.literal(1) })
      .parse(JSON.parse(readFileSync(resolve(this.root, 'theme.json'), 'utf8')))
    this.title = manifest.name
  }
  render<K extends keyof Templates>(name: K, data: Templates[K]) {
    const override = resolve(this.root, name + '.ejs')
    const path = existsSync(override) ? override : resolve('src/publishing/views', name + '.ejs')
    return ejs.renderFile(
      path,
      { ...data, base: this.base, theme: this.title },
      { cache: process.env.NODE_ENV === 'production' },
    )
  }
}
