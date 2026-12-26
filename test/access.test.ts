import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { classroom, examBody, PASSWORD, PDF, PNG, sampleQuestions, settings, startApp } from './helpers.ts'

const { app, client, signIn, db } = await startApp()
const room = await classroom(signIn)
const { teacher, student, classId, joinCode, examId, assignmentId } = room
const outsider = await signIn('student')
const rival = await signIn('teacher')
const admin = await signIn('admin')

test('every API route refuses anonymous callers', async () => {
  const id = classId
  const routes: [string, string][] = [
    ['GET', '/admin/users'], ['GET', '/admin/audit'], ['GET', '/admin/overview'], ['POST', `/admin/users/${id}/reset-password`],
    ['GET', '/classes'], ['POST', '/classes'], ['POST', '/classes/join'], ['GET', `/classes/${id}`], ['GET', `/classes/${id}/gradebook`],
    ['GET', '/exams'], ['POST', '/exams'], ['GET', `/exams/${examId}`], ['PUT', `/exams/${examId}`], ['DELETE', `/exams/${examId}`],
    ['GET', '/assignments'], ['POST', '/assignments'], ['GET', '/assignments/by-code/ABC'], ['GET', `/assignments/${assignmentId}/results`],
    ['POST', '/attempts'], ['GET', `/attempts/${id}`], ['PUT', `/attempts/${id}/marks`],
    ['GET', '/homework'], ['POST', '/homework'], ['GET', `/homework/${id}`], ['PUT', `/homework/${id}/work`], ['PUT', `/homework/${id}/works/${id}`],
    ['GET', '/materials'], ['POST', '/materials'], ['GET', `/files/${id}`], ['PUT', '/auth/me/prefs'], ['PUT', '/auth/me/password'],
  ]
  for (const [method, url] of routes) assert.equal((await client().send(method as 'GET', url)).status, 401, `${method} ${url}`)
})

test('students cannot use teacher or admin features', async () => {
  for (const url of ['/exams', `/exams/${examId}`, `/assignments/${assignmentId}/results`, '/admin/users', '/admin/audit']) {
    assert.equal((await student.get(url)).status, 403, url)
  }
  assert.equal((await student.post('/classes', { name: 'x', subject: 'x', grade: 1, description: '' })).status, 403)
  assert.equal((await student.get(`/classes/${classId}/gradebook`)).status, 404)
  assert.equal((await student.post(`/classes/${classId}/posts`, { body: 'x' })).status, 404)
  assert.equal((await teacher.get('/admin/users')).status, 403)
})

test('another teacher sees nothing of this class', async () => {
  for (const url of [`/classes/${classId}`, `/classes/${classId}/gradebook`, `/exams/${examId}`, `/assignments/${assignmentId}/results`]) {
    assert.equal((await rival.get(url)).status, 404, url)
  }
  assert.equal((await rival.put(`/exams/${examId}`, examBody())).status, 404)
  assert.equal((await rival.del(`/exams/${examId}`)).status, 404)
  assert.equal((await rival.del(`/assignments/${assignmentId}`)).status, 404)
  assert.equal((await rival.put(`/classes/${classId}/archived`, { archived: true })).status, 404)
  assert.deepEqual((await rival.get('/exams')).body, [])
  const own = (await rival.post('/exams', examBody())).body.id
  assert.equal((await rival.post('/assignments', { examId: own, classIds: [classId], ...settings })).status, 404)
})

test('students outside the class get neither the class nor its exam', async () => {
  assert.equal((await outsider.get(`/classes/${classId}`)).status, 404)
  assert.equal((await outsider.post('/attempts', { assignmentId })).status, 404)
  const code = (await teacher.get('/assignments')).body[0].code
  assert.equal((await outsider.get(`/assignments/by-code/${code}`)).status, 404)
  assert.equal((await student.get(`/assignments/by-code/${code}`)).status, 200)
})

test('the join code is only shown to the teacher', async () => {
  assert.equal((await student.get(`/classes/${classId}`)).raw.includes(joinCode), false)
  assert.equal((await student.get('/classes')).raw.includes(joinCode), false)
})

test('an admin can manage everything but not lock themself out', async () => {
  assert.equal((await admin.get(`/classes/${classId}/gradebook`)).status, 200)
  assert.equal((await admin.get(`/exams/${examId}`)).status, 200)
  assert.equal((await admin.patch(`/admin/users/${admin.id}`, { role: 'student' })).status, 400)
  assert.equal((await admin.patch(`/admin/users/${rival.id}`, { status: 'disabled' })).status, 204)
  assert.equal((await rival.get('/exams')).status, 401)
  assert.ok((await admin.get('/admin/audit')).body.entries.some((e: any) => e.action === 'user.update'))
})

test('uploads are checked by content, and only the right people can open them', async () => {
  assert.equal((await teacher.upload('trang.html', Buffer.from('<script>'))).status, 400)
  assert.equal((await teacher.upload('anh.svg', Buffer.from('<svg/>'))).status, 400)
  assert.equal((await teacher.upload('gia.png', Buffer.from('<script>alert(1)</script>'))).status, 400)

  const file = (await teacher.upload('Bài "1"\r\nx: y.pdf', PDF)).body
  assert.equal((await student.get(`/files/${file.id}`)).status, 404)
  const material = { title: 'Bài 1', description: '', subject: 'Toán', topic: '', classIds: [classId], fileId: file.id, url: null }
  const materialId = (await teacher.post('/materials', material)).body.id
  const opened = await student.get(`/files/${file.id}`)
  assert.equal(opened.status, 200)
  assert.equal(opened.headers['x-content-type-options'], 'nosniff')
  assert.equal(opened.headers['x'], undefined)
  assert.equal((await outsider.get(`/files/${file.id}`)).status, 404)
  assert.deepEqual((await outsider.get('/materials')).body, [])
  assert.equal((await student.get('/materials')).body.length, 1)
  assert.equal((await student.del(`/materials/${materialId}`)).status, 403)
  assert.equal((await teacher.get('/files/..%2f..%2fpackage.json')).status, 404)
})

// Over a real socket: fastify.inject() never settles when a body is refused half-way.
test('oversized uploads are cut off, whether or not they announce their size', async () => {
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: 'http://localhost' }, payload: { email: teacher.email, password: PASSWORD } })
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const body = new Blob([PDF, new Uint8Array(26 * 1024 * 1024)])
  for (const payload of [body, body.stream()]) {
    const res = await fetch(`${address}/api/files`, {
      method: 'POST',
      headers: { origin: 'http://localhost', cookie: `session=${login.cookies[0]!.value}`, 'content-type': 'application/octet-stream', 'x-file-name': 'to.pdf' },
      body: payload,
      duplex: 'half',
    } as RequestInit)
    assert.equal(res.status, 413)
  }
})

test('nobody can attach a file they do not own to read it', async () => {
  const secret = (await teacher.upload('rieng.png', PNG)).body.id
  const thief = await signIn('teacher')
  const [q] = sampleQuestions()
  assert.equal((await thief.post('/exams', examBody([{ ...q!, imageId: secret }]))).status, 400)
  assert.equal((await thief.post('/materials', { title: 'x', description: '', subject: 'Toán', topic: '', classIds: [], fileId: secret, url: null })).status, 400)
  const prefs = { hue: 285, mode: 'light', background: 'image', imageId: secret, veil: 20, corners: 'soft', textSize: 'normal' }
  assert.equal((await thief.put('/auth/me/prefs', prefs)).status, 400)
  assert.equal((await teacher.put('/auth/me/prefs', prefs)).status, 204)
})

test('links that could run code are refused', async () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,x', ' javascript:alert(1)', 'file:///etc/passwd']) {
    const res = await teacher.post('/materials', { title: 'x', description: '', subject: 'Toán', topic: '', classIds: [], fileId: null, url })
    assert.equal(res.status, 400, url)
  }
})

test('SQL in input stays text', async () => {
  const evil = `'; drop table users; --`
  assert.equal((await admin.get(`/admin/users?q=${encodeURIComponent(evil)}`)).body.total, 0)
  assert.equal((await teacher.post(`/classes/${classId}/posts`, { body: evil })).status, 201)
  assert.equal((await student.get(`/classes/${classId}`)).body.posts[0].body, evil)
  assert.ok((await db.query('select count(*)::int as n from users'))[0]!.n > 0)
})

test('server errors do not leak details', async () => {
  const res = await app.inject({ url: '/api/classes/not-a-uuid', headers: {} })
  assert.equal(res.statusCode, 401)
  const bad = await teacher.send('POST', '/exams', Buffer.from('{oops'), { 'content-type': 'application/json' })
  assert.deepEqual([bad.status, bad.body.message], [400, 'Yêu cầu không hợp lệ'])
})

test('a student with the code waits until a teacher lets them in', async () => {
  const { teacher, classId, joinCode, assignmentId } = await classroom(signIn)
  const [asking, refused, stranger] = [await signIn('student'), await signIn('student'), await signIn('student')]
  for (const s of [asking, refused]) assert.deepEqual((await s.post('/classes/join', { code: joinCode })).body, { id: classId, pending: true })

  const [seen] = (await asking.get('/classes')).body
  assert.deepEqual([seen.pending, seen.students, seen.joinCode], [true, 0, undefined])
  assert.equal((await asking.get(`/classes/${classId}`)).status, 404)
  assert.equal((await asking.post('/attempts', { assignmentId })).status, 404)
  assert.deepEqual((await asking.get('/assignments')).body, [])
  assert.equal((await asking.post(`/classes/${classId}/members`, { studentIds: [asking.id] })).status, 404, 'nobody lets themself in')

  assert.equal((await teacher.get('/classes')).body[0].waiting, 2)
  assert.equal((await teacher.get(`/classes/${classId}/gradebook`)).body.requests.length, 2)
  assert.equal((await teacher.del(`/classes/${classId}/requests/${refused.id}`)).status, 204)
  const approved = await teacher.post(`/classes/${classId}/members`, { studentIds: [asking.id, refused.id, stranger.id] })
  assert.deepEqual(approved.body, { added: 1 }, 'only those still asking get in')
  assert.equal((await asking.get(`/classes/${classId}`)).status, 200)
  assert.equal((await refused.get(`/classes/${classId}`)).status, 404)
  assert.deepEqual((await asking.post('/classes/join', { code: joinCode })).body, { id: classId, pending: false })

  await stranger.post('/classes/join', { code: joinCode })
  assert.equal((await stranger.del(`/classes/${classId}/membership`)).status, 204)
  assert.deepEqual((await stranger.get('/classes')).body, [], 'a request can be taken back')
})

test('a second teacher shares the class, but not the owner’s own rights', async () => {
  const essay = [{ id: randomUUID(), type: 'essay' as const, body: 'Chứng minh', points: 10, imageId: null, explanation: '' }]
  const { teacher, student, classId, examId, assignmentId } = await classroom(signIn, {}, essay)
  const [helper, other] = [await signIn('teacher'), await signIn('teacher')]
  const add = (by: typeof teacher, email: string) => by.post(`/classes/${classId}/teachers`, { email })
  assert.equal((await add(helper, helper.email)).status, 404, 'nobody adds themself')
  assert.equal((await add(teacher, student.email)).status, 404, 'a student cannot teach')
  assert.equal((await add(teacher, helper.email)).status, 204)
  assert.equal((await add(teacher, helper.email)).status, 409)
  assert.equal((await add(teacher, teacher.email)).status, 409)

  const file = (await teacher.upload('bai.pdf', PDF)).body.id
  await teacher.post('/materials', { title: 'Của chủ lớp', description: '', subject: 'Toán', topic: '', classIds: [classId], fileId: file, url: null })
  const work = (await student.upload('lam.png', PNG)).body.id
  const attempt = (await student.post('/attempts', { assignmentId })).body.id
  assert.equal((await student.post(`/attempts/${attempt}/submit`, { answers: { [essay[0]!.id]: { text: 'x', files: [work] } } })).status, 204)
  const mark = (by: typeof teacher, points: number) => by.put(`/attempts/${attempt}/marks`, { questionId: essay[0]!.id, points, comment: '' })

  const pages = [`/classes/${classId}`, `/classes/${classId}/gradebook`, `/assignments/${assignmentId}/results`, `/attempts/${attempt}`, `/files/${file}`, `/files/${work}`]
  for (const url of pages) {
    assert.equal((await helper.get(url)).status, 200, url)
    assert.equal((await other.get(url)).status, 404, url)
  }
  assert.equal((await mark(helper, 7)).status, 204)
  assert.equal((await mark(other, 1)).status, 404)
  assert.equal((await helper.get('/materials')).body[0].canEdit, false)
  assert.deepEqual((await other.get('/materials')).body, [])

  // The owner's own things stay the owner's.
  assert.equal((await helper.get(`/exams/${examId}`)).status, 404)
  assert.equal((await helper.del(`/assignments/${assignmentId}`)).status, 403)
  assert.equal((await helper.put(`/assignments/${assignmentId}`, settings)).status, 403)
  assert.equal((await helper.put(`/classes/${classId}/archived`, { archived: true })).status, 403)
  assert.equal((await add(helper, other.email)).status, 403)
  assert.equal((await helper.del(`/classes/${classId}/teachers/${teacher.id}`)).status, 403)

  const ownExam = (await helper.post('/exams', examBody())).body.id
  const given = await helper.post('/assignments', { examId: ownExam, classIds: [classId], ...settings })
  assert.equal(given.status, 201, given.raw)
  const theirs = given.body.ids[0]
  const second = (await student.post('/attempts', { assignmentId: theirs })).body.id
  await helper.post('/materials', { title: 'Của người dạy cùng', description: '', subject: 'Toán', topic: '', classIds: [classId], fileId: null, url: 'https://example.test' })
  assert.equal((await teacher.get(`/assignments/${theirs}/results`)).body.canEdit, true)
  assert.equal((await student.get('/materials')).body.length, 2)
  assert.equal((await student.get(`/classes/${classId}`)).body.teachers, undefined)

  // Once removed, they lose the students' work, even on an exam of their own.
  assert.equal((await teacher.del(`/classes/${classId}/teachers/${helper.id}`)).status, 204)
  for (const url of [...pages, `/assignments/${theirs}/results`, `/attempts/${second}`]) assert.equal((await helper.get(url)).status, 404, url)
  assert.deepEqual((await helper.get(`/assignments/by-exam/${ownExam}/results`)).body.attempts, [])
  assert.deepEqual((await helper.get('/assignments')).body, [])
  assert.equal((await student.get('/materials')).body.length, 1)
  assert.equal((await teacher.del(`/assignments/${theirs}`)).status, 204)
})
