import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Sql } from '../db.ts'
import { allow, audit, badRequest, done, forbidden, idOf, notFound, signedIn, userOf, type Ctx, type User } from '../http.ts'
import { managedClass, teachesClass } from './classes.ts'

const fileIds = z.array(z.uuid()).max(30, 'Mỗi bài tối đa 30 tệp').transform((ids) => [...new Set(ids)])
const details = z.object({
  title: z.string().trim().min(1, 'Hãy đặt tên bài tập').max(200, 'Tên bài tập dài tối đa 200 ký tự'),
  body: z.string().trim().max(5000, 'Lời dặn dài tối đa 5000 ký tự'),
  fileIds,
  dueAt: z.iso.datetime().nullable(),
  allowLate: z.boolean(),
})
const createBody = details.extend({ classIds: z.array(z.uuid()).min(1, 'Hãy chọn ít nhất một lớp').max(50) })
const workBody = z.object({ fileIds, note: z.string().trim().max(2000, 'Lời nhắn dài tối đa 2000 ký tự'), submit: z.boolean() })
const gradeBody = z.object({
  score: z.number().min(0, 'Điểm từ 0 đến 10').max(10, 'Điểm từ 0 đến 10').nullable(),
  comment: z.string().trim().max(2000, 'Lời nhận xét dài tối đa 2000 ký tự'),
  redo: z.boolean(),
})
const workParams = z.object({ id: z.uuid(), student: z.uuid() })

/** SQL for the files of a uuid[] column, in the order they were put. */
const filesOf = (column: string) => `(select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size) order by x.n), '[]')
  from unnest(${column}) with ordinality x(id, n) join files f on f.id = x.id)`
const columns = `h.id, h.title, h.body, h.due_at as "dueAt", h.allow_late as "allowLate", h.created_at as "createdAt", h.class_id as "classId",
  c.name as "className", c.subject`
const workColumns = `w.note, w.submitted_at as "submittedAt", w.redo, w.score, w.comment, w.graded_at as "gradedAt",
  coalesce(w.submitted_at > h.due_at and not w.redo, false) as late`
/** Once handed in on time, work stays as it was at the deadline; a teacher can still ask for it again. */
const canEdit = `(not c.archived and w.graded_at is null and (coalesce(w.redo, false) or h.due_at is null or h.due_at > now() or (h.allow_late and w.submitted_at is null)))`

/** A person may only attach files of their own, or keep the ones already there. */
async function checkFiles(sql: Sql, user: User, ids: string[], present: string[] = []) {
  const owned = await sql.query('select 1 from files where id = any($1::uuid[]) and (owner_id = $2 or id = any($3::uuid[]))', [ids, user.id, present])
  if (owned.length !== ids.length) throw badRequest('Không tìm thấy tệp vừa tải lên')
}

async function managedHomework(sql: Sql, user: User, id: string) {
  const [row] = await sql.query<{ id: string; title: string; class_id: string; file_ids: string[]; canEdit: boolean }>(
    `select h.id, h.title, h.class_id, h.file_ids, $2 or coalesce(h.author_id = $4, false) or c.teacher_id = $4 as "canEdit"
     from homework h join classes c on c.id = h.class_id where h.id = $1 and ($2 or ($3 and ${teachesClass('$4')}))`,
    [id, user.role === 'admin', user.role === 'teacher', user.id],
  )
  if (!row) throw notFound('Không tìm thấy bài tập này')
  return row
}

async function editableHomework(sql: Sql, user: User, id: string) {
  const row = await managedHomework(sql, user, id)
  if (!row.canEdit) throw forbidden('Chỉ người giao bài hoặc giáo viên tạo lớp mới làm được việc này')
  return row
}

/** Hands in drafts whose deadline has passed for good, for students who forgot the last tap. */
export const submitDrafts = (sql: Sql) =>
  sql.query(`update homework_work w set submitted_at = h.due_at from homework h
    where h.id = w.homework_id and w.submitted_at is null and not w.redo and h.due_at <= now() and not h.allow_late and (w.file_ids <> '{}' or w.note <> '')`)

export async function homeworkRoutes(app: FastifyInstance, { db }: Ctx) {
  app.addHook('preHandler', signedIn)

  app.get('/', async (req) => {
    const user = userOf(req)
    const { classId } = z.object({ classId: z.uuid().optional() }).parse(req.query)
    await submitDrafts(db)
    if (user.role === 'student') {
      return db.query(
        `select ${columns}, ${workColumns}, ${canEdit} as "canEdit", coalesce(cardinality(w.file_ids), 0) as pages
         from homework h join classes c on c.id = h.class_id join class_members me on me.class_id = c.id and me.student_id = $1
           left join homework_work w on w.homework_id = h.id and w.student_id = $1
         where ($2::uuid is null or h.class_id = $2) order by h.created_at desc`,
        [user.id, classId ?? null],
      )
    }
    return db.query(
      `select ${columns}, (select count(*)::int from class_members m where m.class_id = c.id) as students,
         (select count(*)::int from homework_work w where w.homework_id = h.id and w.submitted_at is not null) as submitted,
         (select count(*)::int from homework_work w where w.homework_id = h.id and w.submitted_at is not null and w.graded_at is null) as "toGrade"
       from homework h join classes c on c.id = h.class_id
       where ($1 or ${teachesClass('$2')}) and ($3::uuid is null or h.class_id = $3) order by h.created_at desc`,
      [user.role === 'admin', user.id, classId ?? null],
    )
  })

  app.post('/', { preHandler: allow('teacher') }, async (req, reply) => {
    const user = userOf(req)
    const body = createBody.parse(req.body)
    const ids = await db.tx(async (sql) => {
      await checkFiles(sql, user, body.fileIds)
      const created: string[] = []
      for (const classId of new Set(body.classIds)) {
        const target = await managedClass(sql, user, classId)
        if (target.archived) throw badRequest('Lớp đã lưu trữ, hãy mở lại lớp trước khi giao bài')
        const [row] = await sql.query<{ id: string }>(
          'insert into homework (class_id, author_id, title, body, file_ids, due_at, allow_late) values ($1, $2, $3, $4, $5, $6, $7) returning id',
          [classId, user.id, body.title, body.body, body.fileIds, body.dueAt, body.allowLate],
        )
        created.push(row!.id)
      }
      return created
    })
    return reply.code(201).send({ ids })
  })

  app.get('/:id', async (req) => {
    const user = userOf(req)
    const id = idOf(req)
    await submitDrafts(db)
    if (user.role === 'student') {
      const [row] = await db.query(
        `select ${columns}, ${filesOf('h.file_ids')} as files, ${canEdit} as "canEdit",
           case when w.student_id is not null then jsonb_build_object('files', ${filesOf('w.file_ids')}, 'note', w.note, 'submittedAt', w.submitted_at,
             'redo', w.redo, 'score', w.score, 'comment', w.comment, 'gradedAt', w.graded_at) end as work
         from homework h join classes c on c.id = h.class_id join class_members me on me.class_id = c.id and me.student_id = $2
           left join homework_work w on w.homework_id = h.id and w.student_id = $2 where h.id = $1`,
        [id, user.id],
      )
      if (!row) throw notFound('Không tìm thấy bài tập này')
      return row
    }
    const managed = await managedHomework(db, user, id)
    const [row] = await db.query(`select ${columns}, ${filesOf('h.file_ids')} as files from homework h join classes c on c.id = h.class_id where h.id = $1`, [id])
    const works = await db.query(
      `select u.id as "studentId", u.name, ${workColumns}, ${filesOf('w.file_ids')} as files
       from homework_work w join homework h on h.id = w.homework_id join users u on u.id = w.student_id
       where w.homework_id = $1 and w.submitted_at is not null order by w.submitted_at`,
      [id],
    )
    const missing = await db.query(
      `select u.id, u.name, coalesce(w.redo, false) as redo from class_members m join users u on u.id = m.student_id
         left join homework_work w on w.homework_id = $1 and w.student_id = m.student_id
       where m.class_id = $2 and w.submitted_at is null order by u.name`,
      [id, managed.class_id],
    )
    return { ...row, canEdit: managed.canEdit, works, missing }
  })

  app.put('/:id', { preHandler: allow('teacher') }, async (req, reply) => {
    const user = userOf(req)
    const body = details.parse(req.body)
    await db.tx(async (sql) => {
      const row = await editableHomework(sql, user, idOf(req))
      await checkFiles(sql, user, body.fileIds, row.file_ids)
      await sql.query('update homework set title = $2, body = $3, file_ids = $4, due_at = $5, allow_late = $6 where id = $1', [
        row.id, body.title, body.body, body.fileIds, body.dueAt, body.allowLate,
      ])
    })
    return done(reply)
  })

  app.delete('/:id', { preHandler: allow('teacher') }, async (req, reply) => {
    const row = await editableHomework(db, userOf(req), idOf(req))
    await db.query('delete from homework where id = $1', [row.id])
    await audit(db, req, 'homework.delete', row.title)
    return done(reply)
  })

  /** Saves the student's draft, or hands it in. Work already handed in is updated in place, so it is never un-submitted by mistake. */
  app.put('/:id/work', async (req, reply) => {
    const user = userOf(req)
    const id = idOf(req)
    const body = workBody.parse(req.body)
    if (user.role !== 'student') throw forbidden()
    await db.tx(async (sql) => {
      const [member] = await sql.query('select 1 from homework h join class_members me on me.class_id = h.class_id where h.id = $1 and me.student_id = $2', [id, user.id])
      if (!member) throw notFound('Không tìm thấy bài tập này')
      await sql.query('insert into homework_work (homework_id, student_id) values ($1, $2) on conflict do nothing', [id, user.id])
      const [work] = await sql.query<{ file_ids: string[]; submitted: boolean; canEdit: boolean }>(
        `select w.file_ids, w.submitted_at is not null as submitted, ${canEdit} as "canEdit"
         from homework_work w join homework h on h.id = w.homework_id join classes c on c.id = h.class_id
         where w.homework_id = $1 and w.student_id = $2 for update of w`,
        [id, user.id],
      )
      if (!work!.canEdit) throw badRequest('Bài đã chấm hoặc đã hết hạn nên không sửa được nữa')
      const submitted = body.submit || work!.submitted
      if (submitted && !body.fileIds.length && !body.note) throw badRequest('Hãy thêm ít nhất một ảnh hoặc viết bài làm trước khi nộp')
      await checkFiles(sql, user, body.fileIds, work!.file_ids)
      await sql.query('update homework_work set file_ids = $3, note = $4, submitted_at = case when $5 then now() end where homework_id = $1 and student_id = $2', [
        id, user.id, body.fileIds, body.note, submitted,
      ])
    })
    return done(reply)
  })

  /** Marks one student's work, or gives it back to be done again. */
  app.put('/:id/works/:student', { preHandler: allow('teacher') }, async (req, reply) => {
    const { id, student } = workParams.parse(req.params)
    const body = gradeBody.parse(req.body)
    await managedHomework(db, userOf(req), id)
    const [row] = await db.query(
      body.redo
        ? `update homework_work set redo = true, submitted_at = null, graded_at = null, score = null, comment = $3
           where homework_id = $1 and student_id = $2 and submitted_at is not null returning 1`
        : `update homework_work set graded_at = now(), comment = $3, score = $4
           where homework_id = $1 and student_id = $2 and submitted_at is not null returning 1`,
      body.redo ? [id, student, body.comment] : [id, student, body.comment, body.score],
    )
    if (!row) throw notFound('Học sinh này chưa nộp bài')
    await audit(db, req, body.redo ? 'homework.redo' : 'homework.mark', `${id} ${student}`)
    return done(reply)
  })
}
