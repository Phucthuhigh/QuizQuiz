import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { open, rm } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../db.ts'
import { badRequest, HttpError, idOf, notFound, signedIn, userOf, type Ctx, type Role } from '../http.ts'
import { fileStore, type FileStore } from '../storage.ts'
import { teachesAssignment } from './assignments.ts'
import { teachesClass } from './classes.ts'

const MB = 1024 * 1024
const MAX_FILE = 25 * MB
const quota: Record<Role, number> = { admin: 5120 * MB, teacher: 2048 * MB, student: 200 * MB }

const pk = Buffer.from('PK\x03\x04', 'latin1')
const office = 'application/vnd.openxmlformats-officedocument.'
/** The only types accepted. The content must match the extension, and the stored type is ours, not the browser's. */
const types: Record<string, { mime: string; magic: (head: Buffer) => boolean }> = {
  '.pdf': { mime: 'application/pdf', magic: (b) => b.subarray(0, 5).equals(Buffer.from('%PDF-')) },
  '.png': { mime: 'image/png', magic: (b) => b.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')) },
  '.jpg': { mime: 'image/jpeg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  '.webp': { mime: 'image/webp', magic: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
  '.docx': { mime: `${office}wordprocessingml.document`, magic: (b) => b.subarray(0, 4).equals(pk) },
  '.xlsx': { mime: `${office}spreadsheetml.sheet`, magic: (b) => b.subarray(0, 4).equals(pk) },
  '.pptx': { mime: `${office}presentationml.presentation`, magic: (b) => b.subarray(0, 4).equals(pk) },
}
types['.jpeg'] = types['.jpg']!

function fileName(header: unknown): string {
  try {
    const name = decodeURIComponent(String(header ?? '')).replace(/[\p{Cc}\p{Cf}/\\]/gu, '').trim()
    if (name && name.length <= 200) return name
  } catch {
    // Malformed encoding gets the same answer as a missing name.
  }
  throw badRequest('Tên tệp không hợp lệ')
}

export async function fileRoutes(app: FastifyInstance, { db, config }: Ctx) {
  const store = await fileStore(config)

  app.addHook('preHandler', signedIn)
  app.addContentTypeParser('application/octet-stream', (_req, payload, next) => next(null, payload))

  app.post('/', { bodyLimit: MAX_FILE, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const user = userOf(req)
    const name = fileName(req.headers['x-file-name'])
    const type = types[extname(name).toLowerCase()]
    if (!type) throw badRequest('Chỉ nhận tệp PDF, Word, Excel, PowerPoint và ảnh PNG, JPG, WEBP')
    if (req.headers['content-type'] !== 'application/octet-stream') throw badRequest('Yêu cầu không hợp lệ')

    const id = randomUUID()
    const temp = join(store.dir, `${id}.part`)
    let size = 0
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, next) {
        size += chunk.length
        next(size > MAX_FILE ? new HttpError(413, 'Tệp lớn quá 25 MB') : null, chunk)
      },
    })
    try {
      await pipeline(req.body as Readable, limit, createWriteStream(temp, { flags: 'wx' }))
      const handle = await open(temp)
      const { buffer } = await handle.read(Buffer.alloc(16), 0, 16, 0).finally(() => handle.close())
      if (!type.magic(buffer)) throw badRequest('Nội dung tệp không khớp với đuôi tệp')
      const file = await db.tx(async (sql) => {
        // Locking the user keeps parallel uploads from slipping past the quota together.
        await sql.query('select 1 from users where id = $1 for update', [user.id])
        const [used] = await sql.query<{ bytes: number }>('select coalesce(sum(size), 0)::float8 as bytes from files where owner_id = $1', [user.id])
        if (used!.bytes + size > quota[user.role]) throw new HttpError(413, 'Bạn đã dùng hết dung lượng lưu trữ')
        const [row] = await sql.query<{ id: string }>(
          'insert into files (id, owner_id, name, mime, size) values ($1, $2, $3, $4, $5) returning id, name, mime, size',
          [id, user.id, name, type.mime, size],
        )
        await store.keep(temp, id)
        return row
      })
      // Not awaited: a slow or broken bucket must not keep students from handing in. The hourly sweep retries.
      store.tidy().catch((error) => req.log.error(error))
      return reply.code(201).send(file)
    } finally {
      await rm(temp, { force: true })
    }
  })

  app.get('/:id', async (req, reply) => {
    const user = userOf(req)
    const id = idOf(req)
    const [file] = await db.query(
      `select f.name, f.mime, f.size from files f where f.id = $1 and ($2 or f.owner_id = $3
         or exists (select 1 from materials m join material_classes mc on mc.material_id = m.id
              join class_members me on me.class_id = mc.class_id where m.file_id = f.id and me.student_id = $3)
         or exists (select 1 from exams e where e.file_ids @> array[f.id] and (e.owner_id = $3
              or exists (select 1 from attempts t join assignments a on a.id = t.assignment_id where a.exam_id = e.id and t.student_id = $3)))
         or exists (select 1 from materials m where m.file_id = f.id and m.owner_id = $3)
         or exists (select 1 from homework h join class_members me on me.class_id = h.class_id where h.file_ids @> array[f.id] and me.student_id = $3)
         or ($4 and (
           exists (select 1 from homework h join classes c on c.id = h.class_id left join homework_work w on w.homework_id = h.id and w.submitted_at is not null
              where (h.file_ids @> array[f.id] or w.file_ids @> array[f.id]) and ${teachesClass('$3')}) or
           exists (select 1 from materials m join material_classes mc on mc.material_id = m.id join classes c on c.id = mc.class_id
              where m.file_id = f.id and ${teachesClass('$3')})
           or exists (select 1 from exams e join assignments a on a.exam_id = e.id left join classes c on c.id = a.class_id
              where e.file_ids @> array[f.id] and ${teachesAssignment('$3')})
           or exists (select 1 from attempts t join assignments a on a.id = t.assignment_id join exams e on e.id = a.exam_id
              left join classes c on c.id = a.class_id where t.file_ids @> array[f.id] and ${teachesAssignment('$3')}))))`,
      [id, user.role === 'admin', user.id, user.role === 'teacher'],
    )
    if (!file) throw notFound('Không tìm thấy tệp này')
    const content = await store.read(id)
    const inline = file.mime.startsWith('image/') || file.mime === 'application/pdf'
    return reply
      .type(file.mime)
      .header('content-length', file.size)
      .header('content-disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`)
      .header('cache-control', 'private, max-age=3600')
      .send(content)
  })
}

/** Deletes uploads nothing points to any more. The delay protects files whose form is still open. */
export async function sweepFiles(db: Db, store: FileStore) {
  const removed = await db.query<{ id: string }>(
    `delete from files f where f.created_at < now() - interval '1 day'
       and not exists (select 1 from materials m where m.file_id = f.id)
       and not exists (select 1 from exams e where e.file_ids @> array[f.id])
       and not exists (select 1 from attempts t where t.file_ids @> array[f.id])
       and not exists (select 1 from homework h where h.file_ids @> array[f.id])
       and not exists (select 1 from homework_work w where w.file_ids @> array[f.id])
       and not exists (select 1 from users u where u.prefs->>'imageId' = f.id::text)
     returning f.id`,
  )
  // shortcut: a file whose removal fails here stays in storage unseen, list the bucket against the table if that ever adds up.
  for (const { id } of removed) await store.remove(id)
  await store.tidy()
}
