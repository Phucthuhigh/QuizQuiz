import { createHash } from 'node:crypto'
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { AwsClient } from 'aws4fetch'
import type { Config } from './config.ts'
import { HttpError } from './http.ts'

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** The app's other timers may have moved or removed the file a moment ago. */
const ifMissing = (error: NodeJS.ErrnoException) => {
  if (error.code !== 'ENOENT') throw error
}

/** Uploaded files: in a private S3 bucket (such as Cloudflare R2) when one is set, otherwise on this disk. */
export async function fileStore({ dataDir, s3 }: Pick<Config, 'dataDir' | 's3'>) {
  const dir = join(dataDir, 'uploads')
  await mkdir(dir, { recursive: true })
  const client = s3 && new AwsClient({ accessKeyId: s3.keyId, secretAccessKey: s3.secret, service: 's3', region: 'auto', retries: 2 })

  async function send(method: string, id: string, init: RequestInit = {}) {
    let status = 'no answer'
    try {
      const res = await client!.fetch(`${s3!.url}/${id}`, { method, ...init })
      if (res.ok) return res
      status = String(res.status)
      await res.body?.cancel()
    } catch (error) {
      status = (error as Error).message
    }
    const error = status === '404' ? new HttpError(404, 'Không tìm thấy tệp này') : new HttpError(502, 'Kho lưu tệp đang trục trặc, hãy thử lại sau')
    throw Object.assign(error, { cause: new Error(`bucket ${method} ${id}: ${status}`) })
  }

  /** Moves a file from this disk into the bucket. The checksum makes the bucket refuse a damaged copy. */
  async function move(id: string) {
    const path = join(dir, id)
    const body = await readFile(path).catch(ifMissing)
    if (!body) return
    await send('PUT', id, { body, headers: { 'content-md5': createHash('md5').update(body).digest('base64') }, signal: AbortSignal.timeout(300_000) })
    await rm(path, { force: true })
  }

  async function tidyNow() {
    for (const name of await readdir(dir)) {
      if (name.endsWith('.part')) {
        const info = await stat(join(dir, name)).catch(ifMissing)
        if (info && Date.now() - info.mtimeMs > 864e5) await rm(join(dir, name), { force: true })
      } else if (client && uuid.test(name)) await move(name)
    }
  }
  let tidying: Promise<void> = Promise.resolve()

  return {
    dir,
    /** Takes over a finished file on this disk. It is safe and readable at once; tidy() sends it to the bucket. */
    keep: (path: string, id: string) => rename(path, join(dir, id)),
    /** Looks on the disk first, for files not moved to the bucket yet. */
    async read(id: string): Promise<Readable> {
      const local = await open(join(dir, id)).catch(ifMissing)
      if (local) return local.createReadStream()
      if (!client) throw new HttpError(404, 'Không tìm thấy tệp này')
      return Readable.fromWeb((await send('GET', id)).body! as Parameters<typeof Readable.fromWeb>[0])
    },
    async remove(id: string) {
      await rm(join(dir, id), { force: true })
      if (client) await send('DELETE', id, { signal: AbortSignal.timeout(60_000) })
    },
    /** Drops uploads cut off by a crash, and moves finished files into the bucket. One run at a time. */
    tidy: () => (tidying = tidying.then(tidyNow, tidyNow)),
  }
}

export type FileStore = Awaited<ReturnType<typeof fileStore>>
