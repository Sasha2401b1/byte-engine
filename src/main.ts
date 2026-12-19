import { build } from './core/app.ts'
import { settings } from './core/config.ts'
const config = settings()
const app = await build(config)
await app.listen({ port: config.port, host: '127.0.0.1' })
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close())
