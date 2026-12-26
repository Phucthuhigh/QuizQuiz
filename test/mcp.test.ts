import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classroom, PASSWORD, sampleQuestions, startApp } from './helpers.ts'

const { app, db, signIn } = await startApp()

type Person = Awaited<ReturnType<typeof signIn>>
async function keyFor(person: Person, canWrite = true) {
  const res = await person.post('/agent-keys', { name: 'Claude', canWrite, days: 30, password: PASSWORD })
  assert.equal(res.status, 201, res.raw)
  return res.body.key as string
}

/** Speaks the 2025 protocol, which older agents still use. */
async function rpc(key: string, method: string, params: object = {}, headers: Record<string, string> = {}) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/mcp',
    headers: { authorization: `Bearer ${key}`, accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', ...headers },
    payload: { jsonrpc: '2.0', id: 1, method, params },
  })
  const data = /^data: (.+)$/m.exec(res.body)?.[1] ?? res.body
  return { status: res.statusCode, body: data ? JSON.parse(data) : null }
}
async function use(key: string, name: string, args: object = {}) {
  const { body } = await rpc(key, 'tools/call', { name, arguments: args })
  const text = body.result?.content[0].text ?? body.error.message
  return { failed: Boolean(body.error || body.result.isError), text, data: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : null }
}
const toolNames = async (key: string) => (await rpc(key, 'tools/list')).body.result.tools.map((t: { name: string }) => t.name) as string[]

test('an agent can write an exam, hand it out and read the results', async () => {
  const { teacher, classId, assignmentId } = await classroom(signIn)
  const key = await keyFor(teacher)
  const questions = sampleQuestions().map(({ id, imageId, explanation, ...q }) => q)
  const made = await use(key, 'create_exam', { title: 'Đề của AI', subject: 'Toán', grade: 12, questions })
  assert.equal(made.failed, false, made.text)
  const examId = made.data.id
  assert.equal((await use(key, 'update_exam', { examId, title: 'Đã sửa' })).failed, false)
  const exam = (await teacher.get(`/exams/${examId}`)).body
  assert.equal(exam.title, 'Đã sửa')
  assert.equal(exam.questions.length, 3, 'leaving questions out keeps them')
  const given = await use(key, 'assign_exam', { examId, classIds: [classId], opensAt: null, closesAt: null, durationMin: 90, maxAttempts: 1, shuffle: true, reveal: 'score' })
  assert.equal(given.failed, false, given.text)
  assert.equal((await use(key, 'list_assignments', { classId })).data.length, 2)
  const results = await use(key, 'get_results', { assignmentId })
  assert.equal(results.data.missing.length, 1)
  assert.doesNotMatch(results.text, /@example/, 'student addresses stay on the server')
  const [log] = await db.query(`select target from audit_log where action = 'agent.write' and actor_id = $1 order by id desc limit 1`, [teacher.id])
  assert.equal(log!.target, 'Claude: POST /api/assignments')
})

test('a view-only key cannot change anything', async () => {
  const { teacher, classId } = await classroom(signIn)
  const key = await keyFor(teacher, false)
  assert.deepEqual((await toolNames(key)).filter((n) => !/^(list|get)_/.test(n)), [])
  assert.equal((await use(key, 'post_announcement', { classId, body: 'x' })).failed, true)
  assert.equal((await teacher.get(`/classes/${classId}`)).body.posts.length, 0)
})

test('an agent sees only what its owner may see', async () => {
  const mine = await classroom(signIn)
  const other = await classroom(signIn)
  const key = await keyFor(mine.teacher)
  assert.equal((await use(key, 'get_class', { classId: mine.classId })).failed, false)
  assert.equal((await use(key, 'get_class', { classId: other.classId })).failed, true)
  assert.equal((await use(key, 'get_exam', { examId: other.examId })).failed, true)
  assert.equal((await use(key, 'post_announcement', { classId: other.classId, body: 'x' })).failed, true)
})

test('an agent can send a file from disk and share it, and the upload pass does nothing else', async () => {
  const { teacher, student, classId } = await classroom(signIn)
  const key = await keyFor(teacher)
  const { data } = await use(key, 'start_upload')
  const { authorization } = data.headers
  const pdf = Buffer.from('%PDF-1.7 bài 1')
  const send = (auth: string, content = pdf) =>
    app.inject({ method: 'POST', url: '/api/files', headers: { ...data.headers, authorization: auth, 'x-file-name': encodeURIComponent('Bài 1.pdf') }, payload: content })

  const sent = await send(authorization)
  assert.equal(sent.statusCode, 201, sent.body)
  const fileId = sent.json().id
  const share = (classIds: string[]) => use(key, 'share_file', { title: 'Bài 1', subject: 'Toán', topic: 'Hàm số', fileId, classIds })
  assert.equal((await share([(await classroom(signIn)).classId])).failed, true, 'not into someone else’s class')
  assert.equal((await share([classId])).failed, false)
  const [shared] = (await student.get('/materials')).body
  assert.deepEqual([shared.fileName, shared.subject], ['Bài 1.pdf', 'Toán'])
  assert.equal((await student.get(`/files/${fileId}`)).raw, pdf.toString())

  const given = await use(key, 'assign_homework', { title: 'Tự luyện', fileIds: [fileId], classIds: [classId], dueAt: '2099-01-05T21:00:00+07:00' })
  assert.equal(given.failed, false, given.text)
  const homeworkId = given.data.ids[0]
  const task = (await student.get(`/homework/${homeworkId}`)).body
  assert.deepEqual([task.files[0].id, new Date(task.dueAt).toISOString(), task.allowLate], [fileId, '2099-01-05T14:00:00.000Z', true])
  assert.equal((await use(key, 'update_homework', { homeworkId, title: 'Tự luyện 2' })).failed, false)
  assert.equal((await use(key, 'update_homework', { homeworkId, dueAt: '2099-01-06T23:59:00+07:00' })).failed, false)
  const edited = (await student.get(`/homework/${homeworkId}`)).body
  assert.deepEqual([edited.title, new Date(edited.dueAt).toISOString(), edited.files[0].id], ['Tự luyện 2', '2099-01-06T16:59:00.000Z', fileId])
  await student.put(`/homework/${homeworkId}/work`, { fileIds: [], note: 'x = 2', submit: true })
  assert.equal((await use(key, 'get_homework', { homeworkId })).data.works[0].note, 'x = 2')
  assert.equal((await use(key, 'mark_homework', { homeworkId, studentId: student.id, score: 9, comment: '' })).failed, false)
  assert.equal((await use(key, 'list_homework')).data[0].toGrade, 0)

  assert.equal((await send(authorization, Buffer.from('<script>'))).statusCode, 400)
  assert.equal((await send(`Bearer ${key}`)).statusCode, 401, 'the key itself is not a pass')
  for (const url of ['/api/exams', `/api/files/${fileId}`, '/api/mcp']) {
    assert.equal((await app.inject({ url, headers: { authorization } })).statusCode, 401, url)
  }
  assert.equal((await app.inject({ method: 'POST', url: '/api/materials', headers: { authorization }, payload: {} })).statusCode, 401)

  const realNow = Date.now
  Date.now = () => realNow() + 16 * 60_000
  try {
    assert.equal((await send(authorization)).statusCode, 401, 'expired')
  } finally {
    Date.now = realNow
  }
  await db.query('delete from agent_keys where user_id = $1', [teacher.id])
  assert.equal((await send(authorization)).statusCode, 401, 'a removed key takes its passes with it')
})

test('a key opens the agent endpoint and nothing else', async () => {
  const { teacher, examId } = await classroom(signIn)
  const key = await keyFor(teacher)
  const direct = (method: 'GET' | 'DELETE', url: string, headers = {}) => app.inject({ method, url, headers: { authorization: `Bearer ${key}`, ...headers } })
  for (const url of ['/api/exams', '/api/agent-keys', '/api/admin/users']) assert.equal((await direct('GET', url)).statusCode, 401, url)
  assert.equal((await direct('DELETE', `/api/exams/${examId}`, { 'x-agent-call': 'guess' })).statusCode, 401)
  assert.equal((await rpc('qq_wrong', 'tools/list')).status, 401)
  assert.equal((await rpc(key, 'tools/list', {}, { origin: 'https://evil.test' })).status, 403)
  assert.equal((await teacher.post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401, 'a browser session is not a key')
})

test('keys need the password, are stored hashed, and students get none', async () => {
  const teacher = await signIn('teacher')
  const body = { name: 'Claude', canWrite: true, days: 30, password: PASSWORD }
  assert.equal((await teacher.post('/agent-keys', { ...body, password: 'sai-mat-khau-1' })).status, 400)
  assert.equal((await (await signIn('student')).post('/agent-keys', body)).status, 403)
  const key = await keyFor(teacher)
  assert.doesNotMatch(JSON.stringify([await db.query('select * from agent_keys'), (await teacher.get('/agent-keys')).body]), new RegExp(key))
})

test('a key stops working once it is removed, expired, or its owner loses access', async () => {
  const owner = async () => {
    const teacher = await signIn('teacher')
    const key = await keyFor(teacher)
    assert.equal((await rpc(key, 'tools/list')).status, 200)
    return { teacher, status: async () => (await rpc(key, 'tools/list')).status }
  }
  const removed = await owner()
  const [listed] = (await removed.teacher.get('/agent-keys')).body
  assert.equal((await (await signIn('teacher')).del(`/agent-keys/${listed.id}`)).status, 404, 'not someone else’s to remove')
  assert.equal((await removed.teacher.del(`/agent-keys/${listed.id}`)).status, 204)
  assert.equal(await removed.status(), 401)

  const expired = await owner()
  await db.query('update agent_keys set expires_at = now() where user_id = $1', [expired.teacher.id])
  assert.equal(await expired.status(), 401)

  const changed = await owner()
  assert.equal((await changed.teacher.put('/auth/me/password', { current: PASSWORD, next: 'bang-lang-tim-2026' })).status, 204)
  assert.equal(await changed.status(), 401)

  const disabled = await owner()
  await (await signIn('admin')).patch(`/admin/users/${disabled.teacher.id}`, { status: 'disabled' })
  assert.equal(await disabled.status(), 401)
})
