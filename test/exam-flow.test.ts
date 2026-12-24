import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { Question } from '../server/questions.ts'
import { sweepFiles } from '../server/routes/files.ts'
import { classroom, examBody, sampleQuestions, settings, startApp } from './helpers.ts'

const { db, signIn } = await startApp()

const rightAnswers = (q: Question[]) => ({ [q[0]!.id]: 1, [q[1]!.id]: [true, false, true, true], [q[2]!.id]: '7.54' })

test('a student writes, saves, submits and gets the national-exam score', async () => {
  const { teacher, student, assignmentId, questions, classId } = await classroom(signIn)
  const started = await student.post('/attempts', { assignmentId })
  assert.equal(started.status, 201)
  const id = started.body.id
  assert.equal((await student.post('/attempts', { assignmentId })).body.id, id)

  const paper = await student.get(`/attempts/${id}`)
  assert.equal(paper.body.questions.length, 3)
  assert.ok(paper.body.remainingMs > 89 * 60_000)
  assert.doesNotMatch(paper.raw, /BÍ MẬT|"answer":|7,54/)

  const answers = rightAnswers(questions)
  assert.equal((await student.put(`/attempts/${id}/answers`, { answers })).status, 204)
  assert.deepEqual((await student.get(`/attempts/${id}`)).body.answers, answers)
  assert.equal((await student.post(`/attempts/${id}/submit`, { answers })).status, 204)
  assert.equal((await student.put(`/attempts/${id}/answers`, { answers: {} })).status, 409)

  const done = (await student.get(`/attempts/${id}`)).body
  assert.deepEqual([done.score, done.maxScore], [8, 10])
  assert.equal(done.questions[0].answer, 1)
  assert.equal((await student.post('/attempts', { assignmentId })).status, 403)

  const results = (await teacher.get(`/assignments/${assignmentId}/results`)).body
  assert.equal(results.attempts[0].score, 8)
  assert.equal((await teacher.get(`/classes/${classId}/gradebook`)).body.scores[0].score, 8)
})

test('two simultaneous starts give one attempt', async () => {
  const { student, assignmentId } = await classroom(signIn)
  const [a, b] = await Promise.all([student.post('/attempts', { assignmentId }), student.post('/attempts', { assignmentId })])
  assert.equal(a.body.id, b.body.id)
})

test('the reply to a start waits until the attempt is saved', async () => {
  const { student, assignmentId } = await classroom(signIn)
  const tx = db.tx
  let saved = false
  db.tx = async (work) => {
    const result = await tx(work)
    await new Promise((resolve) => setTimeout(resolve, 50))
    saved = true
    return result
  }
  try {
    assert.equal((await student.post('/attempts', { assignmentId })).status, 201)
    assert.ok(saved)
  } finally {
    db.tx = tx
  }
})

test('scores and answers stay hidden until the teacher releases them', async () => {
  const closesAt = new Date(Date.now() + 3600_000).toISOString()
  for (const [reveal, score, answers] of [['none', false, false], ['score', true, false], ['answers_after_close', true, false]] as const) {
    const { student, assignmentId, questions } = await classroom(signIn, { reveal, closesAt })
    const { id } = (await student.post('/attempts', { assignmentId })).body
    assert.equal((await student.post(`/attempts/${id}/submit`, { answers: rightAnswers(questions) })).status, 204)
    const res = await student.get(`/attempts/${id}`)
    assert.equal('score' in res.body, score, reveal)
    assert.equal(res.body.questions.length > 0, answers, reveal)
    assert.doesNotMatch(res.raw, /BÍ MẬT/)
    const [listed] = (await student.get('/assignments')).body
    assert.equal(listed.bestScore, score ? 8 : null, reveal)
    if (reveal === 'answers_after_close') {
      await db.query(`update assignments set closes_at = now() where id = $1`, [assignmentId])
      assert.match((await student.get(`/attempts/${id}`)).raw, /BÍ MẬT/)
    }
  }
})

test('opening hours and attempt limits hold on the server', async () => {
  const future = new Date(Date.now() + 3600_000).toISOString()
  const early = await classroom(signIn, { opensAt: future })
  assert.equal((await early.student.post('/attempts', { assignmentId: early.assignmentId })).status, 403)
  const late = await classroom(signIn)
  await db.query('update assignments set closes_at = now() where id = $1', [late.assignmentId])
  assert.equal((await late.student.post('/attempts', { assignmentId: late.assignmentId })).status, 403)
})

test('an attempt that runs out of time is handed in with the saved answers', async () => {
  const { student, assignmentId, questions } = await classroom(signIn)
  const { id } = (await student.post('/attempts', { assignmentId })).body
  await student.put(`/attempts/${id}/answers`, { answers: { [questions[0]!.id]: 1 } })
  await db.query(`update attempts set deadline = now() - interval '1 minute' where id = $1`, [id])
  assert.equal((await student.post(`/attempts/${id}/submit`, { answers: rightAnswers(questions) })).status, 409)
  const res = (await student.get(`/attempts/${id}`)).body
  assert.equal(res.score, 3)
  assert.ok(res.submittedAt)
})

test('fixing a wrong key marks submitted work again, but the structure is frozen', async () => {
  const { teacher, student, assignmentId, examId, questions } = await classroom(signIn)
  const { id } = (await student.post('/attempts', { assignmentId })).body
  await student.post(`/attempts/${id}/submit`, { answers: { [questions[0]!.id]: 2 } })
  assert.equal((await student.get(`/attempts/${id}`)).body.score, 0)
  const fixed = questions.map((q) => (q.type === 'single' ? { ...q, answer: 2 } : q))
  assert.deepEqual((await teacher.put(`/exams/${examId}`, examBody(fixed))).body, { regraded: 1 })
  assert.equal((await student.get(`/attempts/${id}`)).body.score, 3)
  assert.equal((await teacher.put(`/exams/${examId}`, examBody(fixed.slice(1)))).status, 409)
  assert.equal((await teacher.del(`/exams/${examId}`)).status, 409)
})

test('unfinished exams cannot be handed out', async () => {
  const teacher = await signIn('teacher')
  const [q] = sampleQuestions()
  const examId = (await teacher.post('/exams', examBody([{ ...q!, answer: null } as Question]))).body.id
  const res = await teacher.post('/assignments', { examId, classIds: [], ...settings })
  assert.match(res.body.message, /Câu 1 chưa chọn đáp án đúng/)
})

test('essays: the student attaches work, the teacher marks it', async () => {
  const essay: Question = { id: randomUUID(), type: 'essay', body: 'Chứng minh', imageId: null, points: 5, explanation: '' }
  const { teacher, student, assignmentId } = await classroom(signIn, {}, [essay])
  const photo = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
  const fileId = (await student.upload('bai-lam.jpg', photo)).body.id
  const { id } = (await student.post('/attempts', { assignmentId })).body
  assert.equal((await teacher.get(`/files/${fileId}`)).status, 404)
  await student.post(`/attempts/${id}/submit`, { answers: { [essay.id]: { text: '', files: [fileId] } } })
  assert.equal((await teacher.get(`/files/${fileId}`)).status, 200)
  assert.equal((await teacher.get('/assignments')).body[0].toGrade, 1)

  const mark = { questionId: essay.id, points: 4.5, comment: 'Tốt' }
  assert.equal((await student.put(`/attempts/${id}/marks`, mark)).status, 403)
  assert.equal((await teacher.put(`/attempts/${id}/marks`, { ...mark, points: 6 })).status, 400)
  assert.equal((await teacher.put(`/attempts/${id}/marks`, mark)).status, 204)
  const res = (await student.get(`/attempts/${id}`)).body
  assert.deepEqual([res.score, res.needsGrading, res.marks[essay.id].comment], [4.5, false, 'Tốt'])

  const stranger = await signIn('student')
  assert.equal((await stranger.get(`/attempts/${id}`)).status, 404)
})

test('link-only exams accept any signed-in student', async () => {
  const { teacher, examId } = await classroom(signIn)
  await teacher.post('/assignments', { examId, classIds: [], ...settings })
  const { code } = (await teacher.get('/assignments')).body[0]
  const guest = await signIn('student')
  const intro = await guest.get(`/assignments/by-code/${code.toLowerCase()}`)
  assert.equal(intro.status, 200)
  assert.equal((await guest.post('/attempts', { assignmentId: intro.body.id })).status, 201)
})

test('the sweep removes only old files that nothing uses', async () => {
  const teacher = await signIn('teacher')
  const pdf = Buffer.from('%PDF-1.7')
  const [used, unused] = [(await teacher.upload('a.pdf', pdf)).body.id, (await teacher.upload('b.pdf', pdf)).body.id]
  await teacher.post('/materials', { title: 'a', description: '', subject: 'Toán', topic: '', classIds: [], fileId: used, url: null })
  await db.query(`update files set created_at = now() - interval '2 days' where id = any($1::uuid[])`, [[used, unused]])
  const { mkdtemp, mkdir } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const dir = await mkdtemp(`${tmpdir()}/quizquiz-sweep-`)
  await mkdir(`${dir}/uploads`)
  await sweepFiles(db, dir)
  assert.equal((await teacher.get(`/files/${unused}`)).status, 404)
  assert.equal((await teacher.get('/materials')).body.length, 1)
})

test('results count choices and combine every class given the same exam', async () => {
  const { teacher, student, examId, assignmentId, questions } = await classroom(signIn)
  const { ids } = (await teacher.post('/assignments', { examId, classIds: [], ...settings })).body
  const second = await signIn('student')
  const wrong = { [questions[0]!.id]: 3, [questions[1]!.id]: [false, false, null, true] }
  for (const [who, assigned, answers] of [[student, assignmentId, rightAnswers(questions)], [second, ids[0], wrong]] as const) {
    const { id } = (await who.post('/attempts', { assignmentId: assigned })).body
    assert.equal((await who.post(`/attempts/${id}/submit`, { answers })).status, 204)
  }
  const one = (await teacher.get(`/assignments/${assignmentId}/results`)).body
  assert.deepEqual(one.questionList[0].choices, [0, 1, 0, 0])
  const all = await teacher.get(`/assignments/by-exam/${examId}/results`)
  assert.equal(all.body.attempts.length, 2)
  assert.deepEqual(all.body.questionList.map((q: { choices?: number[] }) => q.choices), [[0, 1, 0, 1], [1, 2, 1, 0], undefined])
  assert.equal((await (await signIn('teacher')).get(`/assignments/by-exam/${examId}/results`)).status, 404)
  assert.equal((await student.get(`/assignments/by-exam/${examId}/results`)).status, 403)
})
