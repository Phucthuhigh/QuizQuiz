import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Sql } from '../db.ts'
import { allow, audit, badRequest, done, idOf, notFound, signedIn, userOf, type Ctx, type User } from '../http.ts'
import { newCode } from '../security.ts'

const classBody = z.object({
  name: z.string().trim().min(1, 'Hãy đặt tên lớp').max(80, 'Tên lớp dài tối đa 80 ký tự'),
  subject: z.string().trim().min(1, 'Hãy nhập môn học').max(40),
  grade: z.number().int().min(1).max(13),
  description: z.string().trim().max(500, 'Mô tả dài tối đa 500 ký tự'),
})
const postBody = z.object({ body: z.string().trim().min(1, 'Hãy viết nội dung thông báo').max(4000, 'Thông báo dài tối đa 4000 ký tự') })
const postParams = z.object({ id: z.uuid(), other: z.uuid() })

type ClassRow = { id: string; teacher_id: string; archived: boolean }

/** Loads a class the user teaches (or any class, for an admin). */
export async function managedClass(sql: Sql, user: User, id: string): Promise<ClassRow> {
  const [row] = await sql.query<ClassRow>('select id, teacher_id, archived from classes where id = $1', [id])
  if (!row || (user.role !== 'admin' && (user.role !== 'teacher' || row.teacher_id !== user.id))) throw notFound('Không tìm thấy lớp này')
  return row
}

async function visibleClass(sql: Sql, user: User, id: string) {
  if (user.role !== 'student') return managedClass(sql, user, id)
  const [row] = await sql.query('select 1 from class_members where class_id = $1 and student_id = $2', [id, user.id])
  if (!row) throw notFound('Không tìm thấy lớp này')
}

const columns = `c.id, c.name, c.subject, c.grade, c.description, c.archived, c.created_at as "createdAt", t.name as teacher,
  (select count(*)::int from class_members m where m.class_id = c.id) as students`

export async function classRoutes(app: FastifyInstance, { db }: Ctx) {
  app.addHook('preHandler', signedIn)

  app.get('/', async (req) => {
    const user = userOf(req)
    if (user.role === 'student') {
      return db.query(
        `select ${columns} from classes c join users t on t.id = c.teacher_id join class_members me on me.class_id = c.id
         where me.student_id = $1 order by c.archived, c.created_at desc`,
        [user.id],
      )
    }
    return db.query(
      `select ${columns}, c.join_code as "joinCode" from classes c join users t on t.id = c.teacher_id
       where $1 or c.teacher_id = $2 order by c.archived, c.created_at desc`,
      [user.role === 'admin', user.id],
    )
  })

  app.post('/', { preHandler: allow('teacher') }, async (req, reply) => {
    const body = classBody.parse(req.body)
    const [row] = await db.query(
      'insert into classes (teacher_id, name, subject, grade, description, join_code) values ($1, $2, $3, $4, $5, $6) returning id',
      [userOf(req).id, body.name, body.subject, body.grade, body.description, newCode()],
    )
    return reply.code(201).send(row)
  })

  app.post('/join', { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } }, async (req) => {
    const user = userOf(req)
    if (user.role !== 'student') throw badRequest('Chỉ tài khoản học sinh mới vào lớp bằng mã')
    const { code } = z.object({ code: z.string().trim().toUpperCase().max(20) }).parse(req.body)
    const [row] = await db.query<{ id: string }>('select id from classes where join_code = $1 and not archived', [code])
    if (!row) throw notFound('Không có lớp nào dùng mã này, hãy kiểm tra lại với giáo viên')
    await db.query('insert into class_members (class_id, student_id) values ($1, $2) on conflict do nothing', [row.id, user.id])
    return row
  })

  app.get('/:id', async (req) => {
    const user = userOf(req)
    const id = idOf(req)
    await visibleClass(db, user, id)
    const manages = user.role !== 'student'
    const [row] = await db.query(
      `select ${columns} ${manages ? ', c.join_code as "joinCode"' : ''} from classes c join users t on t.id = c.teacher_id where c.id = $1`,
      [id],
    )
    const posts = await db.query(
      `select p.id, p.body, p.created_at as "createdAt", u.name as author from posts p join users u on u.id = p.author_id
       where p.class_id = $1 order by p.created_at desc limit 100`,
      [id],
    )
    return { ...row, posts }
  })

  app.put('/:id', async (req, reply) => {
    const row = await managedClass(db, userOf(req), idOf(req))
    const body = classBody.parse(req.body)
    await db.query('update classes set name = $2, subject = $3, grade = $4, description = $5 where id = $1', [
      row.id, body.name, body.subject, body.grade, body.description,
    ])
    return done(reply)
  })

  app.put('/:id/archived', async (req, reply) => {
    const row = await managedClass(db, userOf(req), idOf(req))
    const { archived } = z.object({ archived: z.boolean() }).parse(req.body)
    await db.query('update classes set archived = $2 where id = $1', [row.id, archived])
    await audit(db, req, archived ? 'class.archive' : 'class.restore', row.id)
    return done(reply)
  })

  app.post('/:id/join-code', async (req) => {
    const row = await managedClass(db, userOf(req), idOf(req))
    const joinCode = newCode()
    await db.query('update classes set join_code = $2 where id = $1', [row.id, joinCode])
    return { joinCode }
  })

  /** Members with their best score per assignment: the gradebook. */
  app.get('/:id/gradebook', async (req) => {
    const row = await managedClass(db, userOf(req), idOf(req))
    const students = await db.query(
      `select u.id, u.name, u.email, m.joined_at as "joinedAt" from class_members m join users u on u.id = m.student_id
       where m.class_id = $1 order by u.name`,
      [row.id],
    )
    const assignments = await db.query(
      `select a.id, e.title from assignments a join exams e on e.id = a.exam_id where a.class_id = $1 order by a.created_at`,
      [row.id],
    )
    const scores = await db.query(
      `select t.assignment_id as "assignmentId", t.student_id as "studentId", max(t.score) as score, max(t.max_score) as "maxScore"
       from attempts t join assignments a on a.id = t.assignment_id
       where a.class_id = $1 and t.submitted_at is not null group by 1, 2`,
      [row.id],
    )
    return { students, assignments, scores }
  })

  app.delete('/:id/members/:other', async (req, reply) => {
    const { id, other } = postParams.parse(req.params)
    await managedClass(db, userOf(req), id)
    await db.query('delete from class_members where class_id = $1 and student_id = $2', [id, other])
    await audit(db, req, 'class.remove_member', `${id} ${other}`)
    return done(reply)
  })

  app.delete('/:id/membership', async (req, reply) => {
    await db.query('delete from class_members where class_id = $1 and student_id = $2', [idOf(req), userOf(req).id])
    return done(reply)
  })

  app.post('/:id/posts', async (req, reply) => {
    const row = await managedClass(db, userOf(req), idOf(req))
    const { body } = postBody.parse(req.body)
    const [post] = await db.query('insert into posts (class_id, author_id, body) values ($1, $2, $3) returning id', [row.id, userOf(req).id, body])
    return reply.code(201).send(post)
  })

  app.delete('/:id/posts/:other', async (req, reply) => {
    const { id, other } = postParams.parse(req.params)
    await managedClass(db, userOf(req), id)
    await db.query('delete from posts where id = $1 and class_id = $2', [other, id])
    return done(reply)
  })
}
