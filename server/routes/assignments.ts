import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Sql } from '../db.ts'
import { allow, audit, badRequest, done, forbidden, idOf, notFound, signedIn, userOf, type Ctx, type User } from '../http.ts'
import { countChoices, examProblem, type Answers, type Question } from '../questions.ts'
import { newCode } from '../security.ts'
import { finishExpired } from './attempts.ts'
import { managedClass, teachesClass } from './classes.ts'
import { managedExam } from './exams.ts'

export const settings = z.object({
  opensAt: z.coerce.date().nullable(),
  closesAt: z.coerce.date().nullable(),
  durationMin: z.number().int().min(1, 'Thời gian làm bài ít nhất 1 phút').max(600, 'Thời gian làm bài tối đa 600 phút').nullable(),
  maxAttempts: z.number().int().min(1, 'Số lượt ít nhất là 1').max(100).nullable(),
  shuffle: z.boolean(),
  reveal: z.enum(['none', 'score', 'answers', 'answers_after_close']),
})
const createBody = settings.extend({ examId: z.uuid(), classIds: z.array(z.uuid()).max(50) })
const listQuery = z.object({ classId: z.uuid().optional() })

export type Reveal = z.infer<typeof settings>['reveal']

function checkSettings(s: z.infer<typeof settings>) {
  if (s.opensAt && s.closesAt && s.opensAt >= s.closesAt) throw badRequest('Giờ đóng đề phải sau giờ mở đề')
  if (s.reveal === 'answers_after_close' && !s.closesAt) throw badRequest('Muốn hiện đáp án sau khi đóng đề thì cần đặt giờ đóng')
}

/** SQL for "the student may see the score / the answers now". Expects assignments aliased as a. */
export const scoreVisible = `a.reveal <> 'none'`
export const answersVisible = `(a.reveal = 'answers' or (a.reveal = 'answers_after_close' and a.closes_at <= now()))`

/** SQL for "this user may see the work handed in": the class's teachers, or the exam's owner when it went out by link. Aliases a, e, c. */
export const teachesAssignment = (user: string) => `case when a.class_id is null then e.owner_id = ${user} else ${teachesClass(user)} end`

async function managedAssignment(sql: Sql, user: User, id: string) {
  const [row] = await sql.query<{ id: string; class_id: string | null; title: string; ownsExam: boolean; canEdit: boolean }>(
    `select a.id, a.class_id, e.title, $2 or e.owner_id = $3 as "ownsExam", $2 or e.owner_id = $3 or coalesce(c.teacher_id = $3, false) as "canEdit"
     ${joins} where a.id = $1 and ($2 or ${teachesAssignment('$3')})`,
    [id, user.role === 'admin', user.id],
  )
  if (!row) throw notFound('Không tìm thấy bài được giao này')
  return row
}

/** Changing or deleting it touches everyone's work, so that is up to whoever handed it out or owns the class. */
async function editableAssignment(sql: Sql, user: User, id: string) {
  const row = await managedAssignment(sql, user, id)
  if (!row.canEdit) throw forbidden('Chỉ người giao đề hoặc giáo viên tạo lớp mới làm được việc này')
  return row
}

const columns = `a.id, a.code, a.opens_at as "opensAt", a.closes_at as "closesAt", a.duration_min as "durationMin",
  a.max_attempts as "maxAttempts", a.reveal, a.created_at as "createdAt", a.class_id as "classId", c.name as "className",
  e.title, e.subject, jsonb_array_length(e.questions) as questions`
const joins = 'from assignments a join exams e on e.id = a.exam_id left join classes c on c.id = a.class_id'

/** Adds the caller's own progress. $1 is the student. */
const studentColumns = `${columns},
  (select count(*)::int from attempts t where t.assignment_id = a.id and t.student_id = $1 and t.submitted_at is not null) as "attemptsUsed",
  (select t.id from attempts t where t.assignment_id = a.id and t.student_id = $1 and t.submitted_at is null) as "openAttemptId",
  (select t.id from attempts t where t.assignment_id = a.id and t.student_id = $1 and t.submitted_at is not null
     order by t.submitted_at desc limit 1) as "lastAttemptId",
  case when ${scoreVisible} then (select max(t.score) from attempts t where t.assignment_id = a.id and t.student_id = $1) end as "bestScore",
  (select sum((q->>'points')::float8) from jsonb_array_elements(e.questions) q) as "maxScore"`

async function resultsOf(sql: Sql, questions: Question[], column: 'a.id' | 'a.exam_id', id: string, user: User) {
  const rows = await sql.query(
    `select t.id, t.student_id as "studentId", u.name, u.email, c.name as "className", t.started_at as "startedAt", t.submitted_at as "submittedAt",
       t.score, t.max_score as "maxScore", t.points, t.needs_grading as "needsGrading", t.leaves, t.answers
     from attempts t join users u on u.id = t.student_id join assignments a on a.id = t.assignment_id
       join exams e on e.id = a.exam_id left join classes c on c.id = a.class_id
     where ${column} = $1 and ($2 or ${teachesAssignment('$3')}) order by u.name, t.started_at`,
    [id, user.role === 'admin', user.id],
  )
  const answers = rows.filter((t) => t.submittedAt).map((t) => t.answers as Answers)
  return {
    questionList: questions.map((q) => ({
      id: q.id, type: q.type, points: q.points, body: q.body, choices: countChoices(q, answers), ...(q.type === 'single' && { answer: q.answer }),
    })),
    attempts: rows.map(({ answers: _, ...t }) => t),
  }
}

export async function assignmentRoutes(app: FastifyInstance, { db }: Ctx) {
  app.addHook('preHandler', signedIn)

  app.get('/', async (req) => {
    const user = userOf(req)
    const { classId = null } = listQuery.parse(req.query)
    await finishExpired(db)
    if (user.role === 'student') {
      return db.query(
        `select ${studentColumns} ${joins}
         where ($2::uuid is null or a.class_id = $2) and (
           (exists (select 1 from class_members m where m.class_id = a.class_id and m.student_id = $1) and not c.archived)
           or exists (select 1 from attempts t where t.assignment_id = a.id and t.student_id = $1))
         order by a.created_at desc limit 200`,
        [user.id, classId],
      )
    }
    return db.query(
      `select ${columns}, e.id as "examId", a.shuffle, u.name as owner,
         (select count(*)::int from class_members m where m.class_id = a.class_id) as students,
         (select count(distinct t.student_id)::int from attempts t where t.assignment_id = a.id and t.submitted_at is not null) as submitted,
         (select count(*)::int from attempts t where t.assignment_id = a.id and t.needs_grading) as "toGrade"
       ${joins} join users u on u.id = e.owner_id
       where ($1 or ${teachesAssignment('$2')}) and ($3::uuid is null or a.class_id = $3)
       order by a.created_at desc limit 200`,
      [user.role === 'admin', user.id, classId],
    )
  })

  /** One assignment per class, or a single link-only assignment when no class is chosen. */
  app.post('/', { preHandler: allow('teacher') }, async (req, reply) => {
    const user = userOf(req)
    const body = createBody.parse(req.body)
    checkSettings(body)
    const created = await db.tx(async (sql) => {
      const exam = await managedExam(sql, user, body.examId, 'for share')
      const problem = examProblem(exam.questions)
      if (problem) throw badRequest(`Chưa thể giao đề: ${problem}`)
      const ids: string[] = []
      for (const classId of body.classIds.length ? new Set(body.classIds) : [null]) {
        if (classId) {
          const target = await managedClass(sql, user, classId)
          const [taught] = await sql.query(`select 1 from classes c where c.id = $1 and ${teachesClass('$2')}`, [classId, exam.owner_id])
          if (!taught) throw badRequest('Chủ của đề này không dạy lớp đã chọn')
          if (target.archived) throw badRequest('Lớp đã lưu trữ, hãy mở lại lớp trước khi giao đề')
        }
        const [row] = await sql.query<{ id: string }>(
          `insert into assignments (exam_id, class_id, code, opens_at, closes_at, duration_min, max_attempts, shuffle, reveal)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
          [exam.id, classId, newCode(), body.opensAt, body.closesAt, body.durationMin, body.maxAttempts, body.shuffle, body.reveal],
        )
        ids.push(row!.id)
      }
      await audit(sql, req, 'assignment.create', exam.title)
      return ids
    })
    return reply.code(201).send({ ids: created })
  })

  app.put('/:id', { preHandler: allow('teacher') }, async (req, reply) => {
    const row = await editableAssignment(db, userOf(req), idOf(req))
    const body = settings.parse(req.body)
    checkSettings(body)
    await db.tx(async (sql) => {
      await sql.query(
        'update assignments set opens_at = $2, closes_at = $3, duration_min = $4, max_attempts = $5, shuffle = $6, reveal = $7 where id = $1',
        [row.id, body.opensAt, body.closesAt, body.durationMin, body.maxAttempts, body.shuffle, body.reveal],
      )
      // Students who are writing right now get the new limits too.
      await sql.query(
        `update attempts set deadline = least(started_at + $2::int * interval '1 minute', $3::timestamptz)
         where assignment_id = $1 and submitted_at is null`,
        [row.id, body.durationMin, body.closesAt],
      )
    })
    return done(reply)
  })

  app.delete('/:id', { preHandler: allow('teacher') }, async (req, reply) => {
    const row = await editableAssignment(db, userOf(req), idOf(req))
    await db.query('delete from assignments where id = $1', [row.id])
    await audit(db, req, 'assignment.delete', row.title)
    return done(reply)
  })

  /** What a student sees before starting, found by the code in the shared link. */
  app.get('/by-code/:code', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const user = userOf(req)
    const { code } = z.object({ code: z.string().max(20) }).parse(req.params)
    await finishExpired(db)
    const [row] = await db.query(
      `select ${studentColumns}, e.description,
         (a.class_id is null or $2 or e.owner_id = $1 or ${teachesClass('$1')}
           or exists (select 1 from class_members m where m.class_id = a.class_id and m.student_id = $1)) as allowed
       ${joins} where a.code = $3`,
      [user.id, user.role === 'admin', code.toUpperCase()],
    )
    if (!row) throw notFound('Không có đề nào dùng mã này')
    if (!row.allowed) throw notFound('Đề này chỉ dành cho học sinh trong lớp. Hãy vào lớp bằng mã lớp trước.')
    return row
  })

  app.get('/:id/results', { preHandler: allow('teacher') }, async (req) => {
    const user = userOf(req)
    const row = await managedAssignment(db, user, idOf(req))
    await finishExpired(db)
    const [assignment] = await db.query(
      `select ${columns}, a.shuffle, a.exam_id as "examId", e.questions as content ${joins} where a.id = $1`,
      [row.id],
    )
    const missing = await db.query(
      `select u.id, u.name, u.email from class_members m join users u on u.id = m.student_id
       where m.class_id = $1 and not exists (select 1 from attempts t where t.assignment_id = $2 and t.student_id = u.id) order by u.name`,
      [row.class_id, row.id],
    )
    const { content, ...info } = assignment as { content: Question[] }
    return { ...info, ...(await resultsOf(db, content, 'a.id', row.id, user)), missing, ownsExam: row.ownsExam, canEdit: row.canEdit }
  })

  /** One exam across every class it was given to. */
  app.get('/by-exam/:id/results', { preHandler: allow('teacher') }, async (req) => {
    const user = userOf(req)
    const exam = await managedExam(db, user, idOf(req))
    await finishExpired(db)
    return { id: exam.id, title: exam.title, ...(await resultsOf(db, exam.questions, 'a.exam_id', exam.id, user)) }
  })
}
