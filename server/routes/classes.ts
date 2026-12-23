import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Sql } from '../db.ts'
import { allow, audit, badRequest, conflict, done, forbidden, idOf, notFound, signedIn, userOf, type Ctx, type User } from '../http.ts'
import { newCode } from '../security.ts'
import { emailField } from './auth.ts'

const classBody = z.object({
  name: z.string().trim().min(1, 'Hãy đặt tên lớp').max(80, 'Tên lớp dài tối đa 80 ký tự'),
  subject: z.string().trim().min(1, 'Hãy nhập môn học').max(40),
  grade: z.number().int().min(1).max(13),
  description: z.string().trim().max(500, 'Mô tả dài tối đa 500 ký tự'),
})
const postBody = z.object({ body: z.string().trim().min(1, 'Hãy viết nội dung thông báo').max(4000, 'Thông báo dài tối đa 4000 ký tự') })
const postParams = z.object({ id: z.uuid(), other: z.uuid() })

type ClassRow = { id: string; teacher_id: string; archived: boolean }

/** SQL for "this user teaches the class", as its owner or beside them. Expects classes aliased as c. */
export const teachesClass = (user: string) =>
  `(c.teacher_id = ${user} or exists (select 1 from class_teachers ct where ct.class_id = c.id and ct.teacher_id = ${user}))`

/** Loads a class the user teaches (or any class, for an admin). */
export async function managedClass(sql: Sql, user: User, id: string): Promise<ClassRow> {
  const [row] = await sql.query<ClassRow>(`select c.id, c.teacher_id, c.archived from classes c where c.id = $1 and ($2 or ($3 and ${teachesClass('$4')}))`, [
    id, user.role === 'admin', user.role === 'teacher', user.id,
  ])
  if (!row) throw notFound('Không tìm thấy lớp này')
  return row
}

/** Only the owner decides who else teaches the class and when it closes. */
async function ownedClass(sql: Sql, user: User, id: string): Promise<ClassRow> {
  const row = await managedClass(sql, user, id)
  if (user.role !== 'admin' && row.teacher_id !== user.id) throw forbidden('Chỉ giáo viên tạo lớp mới làm được việc này')
  return row
}

async function visibleClass(sql: Sql, user: User, id: string) {
  if (user.role !== 'student') return managedClass(sql, user, id)
  const [row] = await sql.query('select 1 from class_members where class_id = $1 and student_id = $2', [id, user.id])
  if (!row) throw notFound('Không tìm thấy lớp này')
}

const columns = `c.id, c.name, c.subject, c.grade, c.description, c.archived, c.created_at as "createdAt",
  t.name || coalesce((select string_agg(', ' || u.name, '' order by ct.added_at) from class_teachers ct join users u on u.id = ct.teacher_id where ct.class_id = c.id), '') as teacher,
  (select count(*)::int from class_members m where m.class_id = c.id) as students`
/** What only the teachers of a class see in it. */
const teacherColumns = `${columns}, c.join_code as "joinCode", (select count(*)::int from join_requests r where r.class_id = c.id) as waiting`

export async function classRoutes(app: FastifyInstance, { db }: Ctx) {
  app.addHook('preHandler', signedIn)

  app.get('/', async (req) => {
    const user = userOf(req)
    if (user.role === 'student') {
      const joined = await db.query(
        `select ${columns}, false as pending from classes c join users t on t.id = c.teacher_id join class_members me on me.class_id = c.id
         where me.student_id = $1 order by c.archived, c.created_at desc`,
        [user.id],
      )
      const pending = await db.query(
        `select c.id, c.name, c.subject, c.grade, '' as description, c.archived, t.name as teacher, 0 as students, true as pending
         from join_requests r join classes c on c.id = r.class_id join users t on t.id = c.teacher_id
         where r.student_id = $1 and not c.archived order by r.requested_at desc`,
        [user.id],
      )
      return [...pending, ...joined]
    }
    return db.query(
      `select ${teacherColumns} from classes c join users t on t.id = c.teacher_id
       where $1 or ${teachesClass('$2')} order by c.archived, c.created_at desc`,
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

  /** Asks to join. A teacher of the class lets the student in. */
  app.post('/join', { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } }, async (req) => {
    const user = userOf(req)
    if (user.role !== 'student') throw badRequest('Chỉ tài khoản học sinh mới vào lớp bằng mã')
    const { code } = z.object({ code: z.string().trim().toUpperCase().max(20) }).parse(req.body)
    const [row] = await db.query<{ id: string }>('select id from classes where join_code = $1 and not archived', [code])
    if (!row) throw notFound('Không có lớp nào dùng mã này, hãy kiểm tra lại với giáo viên')
    const [member] = await db.query('select 1 from class_members where class_id = $1 and student_id = $2', [row.id, user.id])
    if (!member) await db.query('insert into join_requests (class_id, student_id) values ($1, $2) on conflict do nothing', [row.id, user.id])
    return { id: row.id, pending: !member }
  })

  app.get('/:id', async (req) => {
    const user = userOf(req)
    const id = idOf(req)
    await visibleClass(db, user, id)
    const manages = user.role !== 'student'
    const [row] = await db.query(
      `select ${manages ? teacherColumns : columns}, c.teacher_id = $2 or $3 as "isOwner" from classes c join users t on t.id = c.teacher_id where c.id = $1`,
      [id, user.id, user.role === 'admin'],
    )
    const teachers = manages && (await db.query(
      `select u.id, u.name, u.email, true as owner, c.created_at as since from classes c join users u on u.id = c.teacher_id where c.id = $1
       union all
       select u.id, u.name, u.email, false, ct.added_at from class_teachers ct join users u on u.id = ct.teacher_id where ct.class_id = $1
       order by owner desc, since`,
      [id],
    ))
    const posts = await db.query(
      `select p.id, p.body, p.created_at as "createdAt", u.name as author from posts p join users u on u.id = p.author_id
       where p.class_id = $1 order by p.created_at desc limit 100`,
      [id],
    )
    return { ...row, posts, ...(teachers && { teachers }) }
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
    const row = await ownedClass(db, userOf(req), idOf(req))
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
    const requests = await db.query(
      `select u.id, u.name, u.email, r.requested_at as "requestedAt" from join_requests r join users u on u.id = r.student_id
       where r.class_id = $1 order by r.requested_at`,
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
    return { students, requests, assignments, scores }
  })

  /** Lets in students who asked to join; anyone else in the list is ignored. */
  app.post('/:id/members', async (req) => {
    const row = await managedClass(db, userOf(req), idOf(req))
    const { studentIds } = z.object({ studentIds: z.array(z.uuid()).min(1).max(500) }).parse(req.body)
    const added = await db.query(
      `with asked as (delete from join_requests where class_id = $1 and student_id = any($2::uuid[]) returning class_id, student_id)
       insert into class_members (class_id, student_id) select class_id, student_id from asked on conflict do nothing returning student_id`,
      [row.id, studentIds],
    )
    await audit(db, req, 'class.approve_member', `${row.id} ${added.map((s) => s.student_id).join(' ')}`)
    return { added: added.length }
  })

  app.delete('/:id/requests/:other', async (req, reply) => {
    const { id, other } = postParams.parse(req.params)
    await managedClass(db, userOf(req), id)
    await db.query('delete from join_requests where class_id = $1 and student_id = $2', [id, other])
    await audit(db, req, 'class.reject_member', `${id} ${other}`)
    return done(reply)
  })

  app.post('/:id/teachers', { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } }, async (req, reply) => {
    const row = await ownedClass(db, userOf(req), idOf(req))
    const { email } = z.object({ email: emailField }).parse(req.body)
    const [teacher] = await db.query<{ id: string }>(`select id from users where email = $1 and role <> 'student' and status = 'active'`, [email])
    if (!teacher) throw notFound('Không có giáo viên nào đang dùng email này')
    const [added] = teacher.id === row.teacher_id ? [] : await db.query(
      'insert into class_teachers (class_id, teacher_id) values ($1, $2) on conflict do nothing returning teacher_id', [row.id, teacher.id])
    if (!added) throw conflict('Người này đã là giáo viên của lớp')
    await audit(db, req, 'class.add_teacher', `${row.id} ${teacher.id}`)
    return done(reply)
  })

  /** The owner removes a teacher, or a teacher leaves. Their exams stay for the students; their materials go with them. */
  app.delete('/:id/teachers/:other', async (req, reply) => {
    const { id, other } = postParams.parse(req.params)
    const user = userOf(req)
    await (other === user.id ? managedClass : ownedClass)(db, user, id)
    await db.tx(async (sql) => {
      const [removed] = await sql.query('delete from class_teachers where class_id = $1 and teacher_id = $2 returning 1', [id, other])
      if (!removed) throw notFound('Không tìm thấy giáo viên này trong lớp')
      await sql.query('delete from material_classes mc using materials m where m.id = mc.material_id and mc.class_id = $1 and m.owner_id = $2', [id, other])
      await audit(sql, req, 'class.remove_teacher', `${id} ${other}`)
    })
    return done(reply)
  })

  app.delete('/:id/members/:other', async (req, reply) => {
    const { id, other } = postParams.parse(req.params)
    await managedClass(db, userOf(req), id)
    await db.query('delete from class_members where class_id = $1 and student_id = $2', [id, other])
    await audit(db, req, 'class.remove_member', `${id} ${other}`)
    return done(reply)
  })

  /** Leaves the class, or takes back the request to join it. */
  app.delete('/:id/membership', async (req, reply) => {
    for (const table of ['class_members', 'join_requests']) {
      await db.query(`delete from ${table} where class_id = $1 and student_id = $2`, [idOf(req), userOf(req).id])
    }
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
