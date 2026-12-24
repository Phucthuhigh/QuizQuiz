import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Sql } from '../db.ts'
import { allow, audit, badRequest, done, idOf, notFound, signedIn, userOf, type Ctx, type User } from '../http.ts'
import { teachesClass } from './classes.ts'

const details = z.object({
  title: z.string().trim().min(1, 'Hãy đặt tên tài liệu').max(200, 'Tên tài liệu dài tối đa 200 ký tự'),
  description: z.string().trim().max(1000, 'Mô tả dài tối đa 1000 ký tự'),
  subject: z.string().trim().min(1, 'Hãy nhập môn học').max(40, 'Tên môn dài tối đa 40 ký tự'),
  topic: z.string().trim().max(60, 'Chủ đề dài tối đa 60 ký tự'),
  classIds: z.array(z.uuid()).max(50),
})
const createBody = details
  .extend({
    fileId: z.uuid().nullable(),
    // Only web links: "javascript:" and friends would run in the reader's session.
    url: z.url({ protocol: /^https?$/, error: 'Đường dẫn phải bắt đầu bằng http:// hoặc https://' }).max(2000).nullable(),
  })
  .refine((b) => (b.fileId === null) !== (b.url === null), 'Hãy chọn một tệp hoặc nhập một đường dẫn')

async function managedMaterial(sql: Sql, user: User, id: string) {
  const [row] = await sql.query<{ id: string; owner_id: string; title: string }>('select id, owner_id, title from materials where id = $1', [id])
  if (!row || (user.role !== 'admin' && row.owner_id !== user.id)) throw notFound('Không tìm thấy tài liệu này')
  return row
}

async function share(sql: Sql, materialId: string, ownerId: string, classIds: string[]) {
  const ids = [...new Set(classIds)]
  const owned = await sql.query(`select 1 from classes c where c.id = any($1::uuid[]) and ${teachesClass('$2')}`, [ids, ownerId])
  if (owned.length !== ids.length) throw badRequest('Chủ của tài liệu này không dạy lớp đã chọn')
  await sql.query('delete from material_classes where material_id = $1', [materialId])
  await sql.query('insert into material_classes (material_id, class_id) select $1, unnest($2::uuid[])', [materialId, ids])
}

export async function materialRoutes(app: FastifyInstance, { db }: Ctx) {
  app.addHook('preHandler', signedIn)

  app.get('/', async (req) => {
    const user = userOf(req)
    const student = user.role === 'student'
    // $1: sees everything, $2: the caller. People only learn about their own classes.
    return db.query(
      `select m.id, m.title, m.description, m.subject, m.topic, m.url, m.created_at as "createdAt", u.name as owner, ($1 or m.owner_id = $2) as "canEdit",
         m.file_id as "fileId", f.name as "fileName", f.mime, f.size,
         (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name), '[]')
          from material_classes mc join classes c on c.id = mc.class_id
          where mc.material_id = m.id and ($1 or ${teachesClass('$2')}
            or exists (select 1 from class_members me where me.class_id = c.id and me.student_id = $2))) as classes
       from materials m join users u on u.id = m.owner_id left join files f on f.id = m.file_id
       where ${
         student
           ? `not $1 and exists (select 1 from material_classes mc join class_members me on me.class_id = mc.class_id
                where mc.material_id = m.id and me.student_id = $2)`
           : `$1 or m.owner_id = $2 or exists (select 1 from material_classes mc join classes c on c.id = mc.class_id
                where mc.material_id = m.id and ${teachesClass('$2')})`
       } order by m.created_at desc`,
      [user.role === 'admin', user.id],
    )
  })

  app.post('/', { preHandler: allow('teacher') }, async (req, reply) => {
    const user = userOf(req)
    const body = createBody.parse(req.body)
    const row = await db.tx(async (sql) => {
      if (body.fileId) {
        const [file] = await sql.query('select 1 from files where id = $1 and owner_id = $2', [body.fileId, user.id])
        if (!file) throw badRequest('Không tìm thấy tệp vừa tải lên')
      }
      const [created] = await sql.query<{ id: string }>(
        'insert into materials (owner_id, title, description, subject, topic, file_id, url) values ($1, $2, $3, $4, $5, $6, $7) returning id',
        [user.id, body.title, body.description, body.subject, body.topic, body.fileId, body.url],
      )
      await share(sql, created!.id, user.id, body.classIds)
      return created
    })
    return reply.code(201).send(row)
  })

  app.put('/:id', { preHandler: allow('teacher') }, async (req, reply) => {
    const body = details.parse(req.body)
    await db.tx(async (sql) => {
      const row = await managedMaterial(sql, userOf(req), idOf(req))
      await sql.query('update materials set title = $2, description = $3, subject = $4, topic = $5 where id = $1', [
        row.id, body.title, body.description, body.subject, body.topic,
      ])
      await share(sql, row.id, row.owner_id, body.classIds)
    })
    return done(reply)
  })

  app.delete('/:id', { preHandler: allow('teacher') }, async (req, reply) => {
    const row = await managedMaterial(db, userOf(req), idOf(req))
    await db.query('delete from materials where id = $1', [row.id])
    await audit(db, req, 'material.delete', row.title)
    return done(reply)
  })
}
