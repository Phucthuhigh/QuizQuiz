import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Db, Sql } from '../db.ts'
import { allow, audit, badRequest, conflict, done, forbidden, idOf, notFound, signedIn, userOf, type Ctx } from '../http.ts'
import { cleanAnswers, makeLayout, type Answers, type Layout, type Mark, type Question } from '../questions.ts'
import { answersVisible, scoreVisible, teachesAssignment } from './assignments.ts'
import { saveGrade } from './exams.ts'

/** Lets the browser's last save arrive after the countdown reaches zero. */
const GRACE = `interval '10 seconds'`

const answersBody = z.object({ answers: z.record(z.string(), z.unknown()) })
const markBody = z.object({
  questionId: z.uuid(),
  points: z.number().min(0).max(100),
  comment: z.string().trim().max(2000, 'Nhận xét dài tối đa 2000 ký tự'),
})

type OpenAttempt = { id: string; answers: Answers; marks: Record<string, Mark>; questions: Question[] }

const openAttempt = `select t.id, t.answers, t.marks, e.questions from attempts t
  join assignments a on a.id = t.assignment_id join exams e on e.id = a.exam_id left join classes c on c.id = a.class_id`

async function submit(sql: Sql, attempt: OpenAttempt) {
  await sql.query('update attempts set submitted_at = least(now(), coalesce(deadline, now())) where id = $1', [attempt.id])
  await saveGrade(sql, attempt.id, attempt.answers, attempt.marks)
}

/** Hands in every attempt whose time ran out, with the answers saved so far. */
export async function finishExpired(db: Db) {
  const [due] = await db.query(`select 1 from attempts where submitted_at is null and deadline + ${GRACE} < now() limit 1`)
  if (!due) return
  await db.tx(async (sql) => {
    const expired = await sql.query<OpenAttempt>(
      `${openAttempt} where t.submitted_at is null and t.deadline + ${GRACE} < now() for update of t skip locked`,
    )
    for (const attempt of expired) await submit(sql, attempt)
  })
}

export async function attemptRoutes(app: FastifyInstance, { db }: Ctx) {
  app.addHook('preHandler', signedIn)

  /** Starts an attempt, or returns the one already in progress. */
  app.post('/', async (req, reply) => {
    const user = userOf(req)
    if (user.role !== 'student') throw forbidden('Chỉ tài khoản học sinh mới làm bài được')
    const { assignmentId } = z.object({ assignmentId: z.uuid() }).parse(req.body)
    await finishExpired(db)
    const attempt = await db.tx(async (sql) => {
      // The row lock on the student makes a double click start one attempt, not two.
      await sql.query('select 1 from users where id = $1 for update', [user.id])
      const [a] = await sql.query(
        `select a.id, a.max_attempts, a.shuffle, e.questions,
           a.opens_at is not null and a.opens_at > now() as early, a.closes_at is not null and a.closes_at <= now() as late,
           (select count(*)::int from attempts t where t.assignment_id = a.id and t.student_id = $2) as used,
           (select t.id from attempts t where t.assignment_id = a.id and t.student_id = $2 and t.submitted_at is null) as open_id
         from assignments a join exams e on e.id = a.exam_id left join classes c on c.id = a.class_id
         where a.id = $1 and (a.class_id is null or (not c.archived and exists (
           select 1 from class_members m where m.class_id = a.class_id and m.student_id = $2))) for share of e`,
        [assignmentId, user.id],
      )
      if (!a) throw notFound('Không tìm thấy bài được giao này')
      if (a.open_id) return { id: a.open_id, resumed: true }
      if (a.early) throw forbidden('Đề chưa mở')
      if (a.late) throw forbidden('Đề đã đóng')
      if (a.max_attempts && a.used >= a.max_attempts) throw forbidden('Bạn đã dùng hết số lượt làm bài')
      const [row] = await sql.query(
        `insert into attempts (assignment_id, student_id, layout, deadline)
         select id, $2, $3::jsonb, least(now() + duration_min * interval '1 minute', closes_at) from assignments where id = $1 returning id`,
        [a.id, user.id, JSON.stringify(makeLayout(a.questions, a.shuffle))],
      )
      return { id: row!.id, resumed: false }
    })
    // Only after the commit: a reply from inside the transaction could reach the student before the attempt exists.
    return reply.code(attempt.resumed ? 200 : 201).send({ id: attempt.id })
  })

  app.get('/:id', async (req) => {
    const user = userOf(req)
    await finishExpired(db)
    const [t] = await db.query(
      `select t.*, u.name as student, e.title, e.questions, a.code, a.closes_at, a.reveal,
         ${scoreVisible} as score_visible, ${answersVisible} as answers_visible,
         ($2 or ($3 and ${teachesAssignment('$4')})) as teaches
       from attempts t join users u on u.id = t.student_id join assignments a on a.id = t.assignment_id join exams e on e.id = a.exam_id
         left join classes c on c.id = a.class_id
       where t.id = $1`,
      [idOf(req), user.role === 'admin', user.role === 'teacher', user.id],
    )
    if (!t || (!t.teaches && t.student_id !== user.id)) throw notFound('Không tìm thấy bài làm này')
    const teaches = t.teaches as boolean

    const submitted = t.submitted_at !== null
    const showScore = submitted && (teaches || t.score_visible)
    const showAnswers = submitted && (teaches || t.answers_visible)
    // Students only get the paper back while writing it or once the answers are released.
    const showPaper = !submitted || showAnswers
    const byId = new Map((t.questions as Question[]).map((q) => [q.id, q]))
    const questions = (t.layout as Layout).map((place) => {
      const { answer, explanation, ...paper } = { answer: undefined, ...byId.get(place.id)! }
      return { ...paper, ...(place.options && { order: place.options }), ...(showAnswers && { answer, explanation }) }
    })
    return {
      id: t.id,
      title: t.title,
      student: t.student,
      assignmentId: t.assignment_id,
      code: t.code,
      reveal: t.reveal,
      closesAt: t.closes_at,
      startedAt: t.started_at,
      submittedAt: t.submitted_at,
      // The countdown uses the server's clock, so a wrong device clock does not matter.
      remainingMs: t.deadline && !submitted ? Math.max(0, t.deadline.getTime() - Date.now()) : null,
      questions: showPaper ? questions : [],
      answers: showPaper ? t.answers : {},
      ...(showScore && { score: t.score, maxScore: t.max_score, needsGrading: t.needs_grading }),
      ...(showAnswers && { points: t.points, marks: t.marks }),
      ...(teaches && { leaves: t.leaves, canGrade: true }),
    }
  })

  async function saveAnswers(sql: Sql, userId: string, id: string, raw: Record<string, unknown>): Promise<OpenAttempt> {
    const [attempt] = await sql.query<OpenAttempt>(
      `${openAttempt} where t.id = $1 and t.student_id = $2 and t.submitted_at is null
         and (t.deadline is null or t.deadline + ${GRACE} > now()) for update of t`,
      [id, userId],
    )
    if (!attempt) throw conflict('Bài làm đã nộp hoặc đã hết giờ')
    const answers = cleanAnswers(attempt.questions, raw)
    const files = [...new Set(Object.values(answers).flatMap((a) => (a && typeof a === 'object' && 'files' in a ? a.files : [])))]
    const owned = await sql.query('select 1 from files where id = any($1::uuid[]) and owner_id = $2', [files, userId])
    if (owned.length !== files.length) throw badRequest('Có tệp đính kèm không còn tồn tại, hãy tải lên lại')
    await sql.query('update attempts set answers = $2::jsonb, file_ids = $3::uuid[] where id = $1', [id, JSON.stringify(answers), files])
    return { ...attempt, answers }
  }

  app.put('/:id/answers', async (req, reply) => {
    const { answers } = answersBody.parse(req.body)
    await db.tx((sql) => saveAnswers(sql, userOf(req).id, idOf(req), answers))
    return done(reply)
  })

  app.post('/:id/submit', async (req, reply) => {
    const { answers } = answersBody.parse(req.body)
    await db.tx(async (sql) => submit(sql, await saveAnswers(sql, userOf(req).id, idOf(req), answers)))
    return done(reply)
  })

  app.post('/:id/leave', async (req, reply) => {
    await db.query('update attempts set leaves = leaves + 1 where id = $1 and student_id = $2 and submitted_at is null', [idOf(req), userOf(req).id])
    return done(reply)
  })

  app.put('/:id/marks', { preHandler: allow('teacher') }, async (req, reply) => {
    const user = userOf(req)
    const { questionId, points, comment } = markBody.parse(req.body)
    await db.tx(async (sql) => {
      const [attempt] = await sql.query<OpenAttempt>(
        `${openAttempt} where t.id = $1 and t.submitted_at is not null and ($2 or ${teachesAssignment('$3')}) for update of t`,
        [idOf(req), user.role === 'admin', user.id],
      )
      if (!attempt) throw notFound('Không tìm thấy bài làm này')
      const question = attempt.questions.find((q) => q.id === questionId)
      if (question?.type !== 'essay') throw badRequest('Chỉ câu tự luận mới chấm tay')
      if (points > question.points) throw badRequest(`Câu này tối đa ${question.points} điểm`)
      await saveGrade(sql, attempt.id, attempt.answers, { ...attempt.marks, [questionId]: { points, comment } })
      await audit(sql, req, 'attempt.mark', `${attempt.id} ${points}`)
    })
    return done(reply)
  })
}
