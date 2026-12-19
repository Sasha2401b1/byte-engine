import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { Settings } from './config.ts'
import type { Views } from './views.ts'
export interface Services {
  db: Pool
  config: Settings
  views: Views
  admin: Views
}
export interface Module {
  register(app: FastifyInstance, services: Services): Promise<void>
}
