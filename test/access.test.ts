import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PASSWORD, classroom, examBody, sampleQuestions, settings, startApp } from './helpers.ts'

const { app, client, signIn, db } = await startApp()
const room = await classroom(signIn)
const { teacher, student, classId, joinCode, examId, assignmentId } = room
const outsider = await signIn('student')
const rival = await signIn('teacher')
const admin = await signIn('admin')
const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(64)])
const PDF = Buffer.from('%PDF-1.7 bài giảng')

test('every API route refuses anonymous callers', async () => {
  const id = classId
  const routes: [string, string][] = [
    ['GET', '/admin/users'], ['GET', '/admin/audit'], ['GET', '/admin/overview'], ['POST', `/admin/users/${id}/reset-password`],
    ['GET', '/classes'], ['POST', '/classes'], ['POST', '/classes/join'], ['GET', `/classes/${id}`], ['GET', `/classes/${id}/gradebook`],
    ['GET', '/exams'], ['POST', '/exams'], ['GET', `/exams/${examId}`], ['PUT', `/exams/${examId}`], ['DELETE', `/exams/${examId}`],
    ['GET', '/assignments'], ['POST', '/assignments'], ['GET', '/assignments/by-code/ABC'], ['GET', `/assignments/${assignmentId}/results`],
    ['POST', '/attempts'], ['GET', `/attempts/${id}`], ['PUT', `/attempts/${id}/marks`],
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
  const material = { title: 'Bài 1', description: '', topic: '', classIds: [classId], fileId: file.id, url: null }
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
  assert.equal((await thief.post('/materials', { title: 'x', description: '', topic: '', classIds: [], fileId: secret, url: null })).status, 400)
  const prefs = { hue: 285, mode: 'light', background: 'image', imageId: secret, veil: 20, corners: 'soft', textSize: 'normal' }
  assert.equal((await thief.put('/auth/me/prefs', prefs)).status, 400)
  assert.equal((await teacher.put('/auth/me/prefs', prefs)).status, 204)
})

test('links that could run code are refused', async () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,x', ' javascript:alert(1)', 'file:///etc/passwd']) {
    const res = await teacher.post('/materials', { title: 'x', description: '', topic: '', classIds: [], fileId: null, url })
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
