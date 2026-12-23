import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import pg from 'pg'

export type Row = Record<string, any>

export interface Sql {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>
}

export interface Db extends Sql {
  tx<T>(fn: (sql: Sql) => Promise<T>): Promise<T>
  close(): Promise<void>
}

/** Real Postgres when a URL is given, otherwise embedded Postgres (PGlite) on disk or in memory. */
export async function openDb(options: { url?: string; dir?: string }): Promise<Db> {
  const db = options.url ? openServer(options.url) : await openEmbedded(options.dir)
  await migrate(db)
  return db
}

function openServer(connectionString: string): Db {
  const pool = new pg.Pool({ connectionString })
  // Without a listener a dropped idle connection would crash the process.
  pool.on('error', (error) => console.error('Idle database connection failed:', error.message))
  return {
    query: async (sql, params) => (await pool.query(sql, params)).rows,
    async tx(fn) {
      const client = await pool.connect()
      try {
        await client.query('begin')
        const result = await fn({ query: async (sql, params) => (await client.query(sql, params)).rows })
        await client.query('commit')
        return result
      } catch (error) {
        await client.query('rollback')
        throw error
      } finally {
        client.release()
      }
    },
    close: () => pool.end(),
  }
}

async function openEmbedded(dir?: string): Promise<Db> {
  if (dir) mkdirSync(dir, { recursive: true })
  const lite = await PGlite.create(dir)
  return {
    query: async <T extends Row>(sql: string, params?: unknown[]) => (await lite.query<T>(sql, params)).rows,
    tx: (fn) =>
      lite.transaction((t) =>
        fn({ query: async <T extends Row>(sql: string, params?: unknown[]) => (await t.query<T>(sql, params)).rows }),
      ),
    close: () => lite.close(),
  }
}

async function migrate(db: Db) {
  const dir = join(import.meta.dirname, 'migrations')
  // Serialises concurrent boots: a migration may run only once, and "if not exists" alone does not survive a race.
  const lock = 'select pg_advisory_xact_lock(7201)'
  await db.tx(async (sql) => {
    await sql.query(lock)
    await sql.query('create table if not exists migrations (name text primary key, applied_at timestamptz not null default now())')
  })
  for (const name of readdirSync(dir).sort()) {
    await db.tx(async (sql) => {
      await sql.query(lock)
      const [done] = await sql.query('select 1 from migrations where name = $1', [name])
      if (done) return
      const statements = readFileSync(join(dir, name), 'utf8').split(/;\s*$/m)
      for (const statement of statements) if (statement.trim()) await sql.query(statement)
      await sql.query('insert into migrations (name) values ($1)', [name])
    })
  }
}
