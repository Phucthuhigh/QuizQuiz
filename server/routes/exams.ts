import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Sql } from '../db.ts'
import { allow, audit, badRequest, conflict, done, idOf, notFound, userOf, type Ctx, type User } from '../http.ts'
import { examProblem, gradeAttempt, questionList, type Answers, type Mark, type Question } from '../questions.ts'

const examBody = z.object({
  title: z.string().trim().min(1, 'Hãy đặt tên đề').max(200, 'Tên đề dài tối đa 200 ký tự'),
  subject: z.string().trim().min(1, 'Hãy nhập môn học').max(40),
  grade: z.number().int().min(1).max(13),
  description: z.string().trim().max(1000, 'Mô tả dài tối đa 1000 ký tự'),
  questions: questionList,
})

export type ExamRow = { id: string; owner_id: string; title: string; questions: Question[] }

export async function managedExam(sql: Sql, user: User, id: string, lock = ''): Promise<ExamRow> {
  const [row] = await sql.query<ExamRow>(`select id, owner_id, title, questions from exams where id = $1 ${lock}`, [id])
  if (!row || (user.role !== 'admin' && row.owner_id !== user.id)) throw notFound('Không tìm thấy đề này')
  return row
}

/** Images must belong to the exam's owner (or the admin editing it), or an exam could expose someone else's file. */
async function imageIds(sql: Sql, questions: Question[], owners: string[]): Promise<string[]> {
  const ids = [...new Set(questions.flatMap((q) => q.imageId ?? []))]
  const found = await sql.query(`select id from files where id = any($1::uuid[]) and owner_id = any($2::uuid[]) and mime like 'image/%'`, [ids, owners])
  if (found.length !== ids.length) throw badRequest('Có hình trong đề không còn tồn tại, hãy tải hình lên lại')
  return ids
}

const shape = (questions: Question[]) =>
  JSON.stringify(questions.map((q) => [q.id, q.type, 'options' in q ? q.options.length : 0]).sort())

export async function examRoutes(app: FastifyInstance, { db }: Ctx) {
  app.addHook('preHandler', allow('teacher'))

  app.get('/', async (req) => {
    const user = userOf(req)
    return db.query(
      `select e.id, e.title, e.subject, e.grade, e.updated_at as "updatedAt", u.name as owner, jsonb_array_length(e.questions) as questions,
         (select count(*)::int from assignments a where a.exam_id = e.id) as assignments
       from exams e join users u on u.id = e.owner_id where $1 or e.owner_id = $2 order by e.updated_at desc`,
      [user.role === 'admin', user.id],
    )
  })

  app.post('/', async (req, reply) => {
    const user = userOf(req)
    const body = examBody.parse(req.body)
    const files = await imageIds(db, body.questions, [user.id])
    const [row] = await db.query(
      `insert into exams (owner_id, title, subject, grade, description, questions, file_ids)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7::uuid[]) returning id`,
      [user.id, body.title, body.subject, body.grade, body.description, JSON.stringify(body.questions), files],
    )
    return reply.code(201).send(row)
  })

  app.get('/:id', async (req) => {
    const { id } = await managedExam(db, userOf(req), idOf(req))
    const [row] = await db.query(
      `select e.id, e.title, e.subject, e.grade, e.description, e.questions,
         exists (select 1 from attempts t join assignments a on a.id = t.assignment_id where a.exam_id = e.id) as "hasAttempts"
       from exams e where e.id = $1`,
      [id],
    )
    return row
  })

  /** Saving after students have started may fix wording and keys but not the structure; submitted work is marked again. */
  app.put('/:id', async (req) => {
    const user = userOf(req)
    const body = examBody.parse(req.body)
    return db.tx(async (sql) => {
      const exam = await managedExam(sql, user, idOf(req), 'for update')
      const files = await imageIds(sql, body.questions, [exam.owner_id, user.id])
      const [used] = await sql.query('select 1 from assignments where exam_id = $1 limit 1', [exam.id])
      const problem = used && examProblem(body.questions)
      if (problem) throw badRequest(`Đề đang được giao nên phải luôn đầy đủ: ${problem}`)
      const attempts = await sql.query<{ id: string; answers: Answers; marks: Record<string, Mark>; submitted: boolean }>(
        `select t.id, t.answers, t.marks, t.submitted_at is not null as submitted from attempts t
         join assignments a on a.id = t.assignment_id where a.exam_id = $1 for update of t`,
        [exam.id],
      )
      if (attempts.length && shape(exam.questions) !== shape(body.questions)) {
        throw conflict('Đã có học sinh làm đề này nên không thể thêm, xoá câu hoặc phương án. Hãy nhân bản đề để sửa.')
      }
      await sql.query(
        `update exams set title = $2, subject = $3, grade = $4, description = $5, questions = $6::jsonb, file_ids = $7::uuid[], updated_at = now()
         where id = $1`,
        [exam.id, body.title, body.subject, body.grade, body.description, JSON.stringify(body.questions), files],
      )
      const submitted = attempts.filter((t) => t.submitted)
      for (const t of submitted) await saveGrade(sql, t.id, t.answers, t.marks)
      return { regraded: submitted.length }
    })
  })

  app.post('/:id/copy', async (req, reply) => {
    const exam = await managedExam(db, userOf(req), idOf(req))
    const [row] = await db.query(
      `insert into exams (owner_id, title, subject, grade, description, questions, file_ids)
       select owner_id, left(title, 190) || ' (bản sao)', subject, grade, description, questions, file_ids from exams where id = $1 returning id`,
      [exam.id],
    )
    return reply.code(201).send(row)
  })

  app.delete('/:id', async (req, reply) => {
    const exam = await managedExam(db, userOf(req), idOf(req))
    const [row] = await db.query(
      'delete from exams where id = $1 and not exists (select 1 from assignments where exam_id = $1) returning id',
      [exam.id],
    )
    if (!row) throw conflict('Đề đang được giao. Hãy xoá các lượt giao trước.')
    await audit(db, req, 'exam.delete', exam.title)
    return done(reply)
  })
}

/** Reads the questions itself: the caller holds the attempt's lock, so this sees any key fix that was saved while it waited. */
export async function saveGrade(sql: Sql, attemptId: string, answers: Answers, marks: Record<string, Mark>) {
  const [exam] = await sql.query<{ questions: Question[] }>(
    `select e.questions from attempts t join assignments a on a.id = t.assignment_id join exams e on e.id = a.exam_id where t.id = $1`,
    [attemptId],
  )
  const g = gradeAttempt(exam!.questions, answers, marks)
  await sql.query('update attempts set points = $2::jsonb, score = $3, max_score = $4, needs_grading = $5, marks = $6::jsonb where id = $1', [
    attemptId, JSON.stringify(g.points), g.score, g.maxScore, g.needsGrading, JSON.stringify(marks),
  ])
}
