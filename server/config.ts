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
  S3_URL: z.string().default(''),
  S3_KEY_ID: z.string().default(''),
  S3_SECRET: z.string().default(''),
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
  s3?: { url: string; keyId: string; secret: string }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const e = schema.parse(env)
  const production = e.NODE_ENV === 'production'
  if (production && !e.PUBLIC_ORIGIN.startsWith('https://')) {
    throw new Error('PUBLIC_ORIGIN must be set to an https:// origin in production')
  }
  if (e.S3_URL && !(e.S3_URL.startsWith('https://') && e.S3_KEY_ID && e.S3_SECRET)) {
    throw new Error('S3_URL must be https:// and needs S3_KEY_ID and S3_SECRET')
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
    ...(e.S3_URL && { s3: { url: e.S3_URL.replace(/\/+$/, ''), keyId: e.S3_KEY_ID, secret: e.S3_SECRET } }),
  }
}
