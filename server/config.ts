import { resolve } from 'node:path'
import { z } from 'zod'

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().default(3000),
  PUBLIC_ORIGIN: z.string().default(''),
  DATABASE_URL: z.string().default(''),
  DATA_DIR: z.string().default('./data'),
  TRUST_PROXY: z.string().default(''),
})

export type Config = {
  production: boolean
  host: string
  port: number
  origin: string
  databaseUrl: string
  dataDir: string
  trustProxy: string
  logger: boolean
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const e = schema.parse(env)
  const production = e.NODE_ENV === 'production'
  if (production && !e.PUBLIC_ORIGIN.startsWith('https://')) {
    throw new Error('PUBLIC_ORIGIN must be set to an https:// origin in production')
  }
  return {
    production,
    host: e.HOST,
    port: e.PORT,
    origin: e.PUBLIC_ORIGIN && new URL(e.PUBLIC_ORIGIN).origin,
    databaseUrl: e.DATABASE_URL,
    dataDir: resolve(e.DATA_DIR),
    trustProxy: e.TRUST_PROXY,
    logger: true,
  }
}
