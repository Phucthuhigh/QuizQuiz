import { createHash } from 'node:crypto'
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { AwsClient } from 'aws4fetch'
import type { Config } from './config.ts'
import { HttpError } from './http.ts'

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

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
    throw new HttpError(status === '404' ? 404 : 502, status === '404' ? 'Không tìm thấy tệp này' : 'Kho lưu tệp đang trục trặc, hãy thử lại sau')
  }

  /** Takes over a finished file on this disk. The checksum makes the bucket refuse a damaged copy. */
  async function put(path: string, id: string) {
    if (!client) return rename(path, join(dir, id))
    const body = await readFile(path)
    await send('PUT', id, { body, headers: { 'content-md5': createHash('md5').update(body).digest('base64') }, signal: AbortSignal.timeout(60_000) })
    await rm(path)
  }

  return {
    dir,
    put,
    /** Looks on the disk first: files from before the bucket was set stay readable until they are moved. */
    async read(id: string): Promise<Readable> {
      const local = await open(join(dir, id)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
      })
      if (local) return local.createReadStream()
      if (!client) throw new HttpError(404, 'Không tìm thấy tệp này')
      return Readable.fromWeb((await send('GET', id)).body! as Parameters<typeof Readable.fromWeb>[0])
    },
    async remove(id: string) {
      await rm(join(dir, id), { force: true })
      if (client) await send('DELETE', id, { signal: AbortSignal.timeout(60_000) })
    },
    /** Drops uploads cut off by a crash, and moves files left on the disk into the bucket. */
    async tidy() {
      for (const name of await readdir(dir)) {
        const path = join(dir, name)
        if (name.endsWith('.part')) {
          if (Date.now() - (await stat(path)).mtimeMs > 864e5) await rm(path, { force: true })
        } else if (client && uuid.test(name)) await put(path, name)
      }
    },
  }
}

export type FileStore = Awaited<ReturnType<typeof fileStore>>
