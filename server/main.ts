import { join } from 'node:path'
import { buildApp } from './app.ts'
import { loadConfig } from './config.ts'
import { openDb } from './db.ts'
import { finishExpired } from './routes/attempts.ts'
import { sweepFiles } from './routes/files.ts'
import { submitDrafts } from './routes/homework.ts'
import { fileStore } from './storage.ts'

const config = loadConfig()
const db = await openDb({ url: config.databaseUrl, dir: join(config.dataDir, 'db') })
const store = await fileStore(config)
const app = await buildApp({ db, config })

function every(ms: number, job: () => Promise<unknown>) {
  return setInterval(() => job().catch((error) => app.log.error(error)), ms)
}
const timers = [
  every(30_000, () => finishExpired(db)),
  every(30_000, () => submitDrafts(db)),
  every(3600_000, () => sweepFiles(db, store)),
  every(3600_000, () => db.query('delete from sessions where expires_at < now()')),
  every(3600_000, () => db.query('delete from agent_keys where expires_at < now()')),
  every(3600_000, () => db.query(`delete from audit_log where at < now() - interval '1 year'`)),
]

async function stop() {
  timers.forEach(clearInterval)
  await app.close()
  await db.close()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)

await app.listen({ host: config.host, port: config.port })
await store.tidy().catch((error) => app.log.error(error))
