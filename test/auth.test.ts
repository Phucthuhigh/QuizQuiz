import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hashPassword, passwordProblem, verifyPassword } from '../server/security.ts'
import { PASSWORD, startApp } from './helpers.ts'

const { app, db, client, signIn } = await startApp()

test('password hashes are salted and verify', async () => {
  const [a, b] = await Promise.all([hashPassword(PASSWORD), hashPassword(PASSWORD)])
  assert.notEqual(a, b)
  assert.equal(await verifyPassword(PASSWORD, a), true)
  assert.equal(await verifyPassword(PASSWORD + 'x', a), false)
})

test('weak passwords are refused', () => {
  for (const weak of ['ngan', 'aaaaaaaaaaaa', 'matkhau123', '1234567890', 'lan.nguyen99']) {
    assert.ok(passwordProblem(weak, 'lan.nguyen@example.test'), weak)
  }
  assert.equal(passwordProblem(PASSWORD, 'lan@example.test'), null)
})

test('students register and are signed in; teachers wait for approval; nobody registers as admin', async () => {
  const student = client()
  assert.equal((await student.post('/auth/register', { email: 'S1@Example.test', name: 'Học Sinh', password: PASSWORD, role: 'student' })).status, 201)
  const me = (await student.get('/auth/me')).body.user
  assert.equal(me.email, 's1@example.test')
  assert.equal('password_hash' in me, false)

  const teacher = client()
  const body = { email: 't1@example.test', name: 'Giáo Viên', password: PASSWORD, role: 'teacher' }
  assert.deepEqual((await teacher.post('/auth/register', body)).body, { pending: true })
  assert.equal((await teacher.get('/auth/me')).body.user, null)
  assert.equal((await teacher.post('/auth/login', body)).body.code, 'PENDING')

  assert.equal((await client().post('/auth/register', { ...body, email: 'a@example.test', role: 'admin' })).status, 400)
  assert.equal((await client().post('/auth/register', body)).status, 409)
})

test('the session cookie is HttpOnly and only its hash is stored', async () => {
  const { email } = await signIn('student')
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: 'http://localhost' }, payload: { email, password: PASSWORD } })
  const cookie = res.cookies[0]!
  assert.equal(cookie.httpOnly, true)
  assert.equal(cookie.sameSite, 'Lax')
  assert.equal((await db.query('select 1 from sessions where token_hash = $1', [cookie.value])).length, 0)
})

test('wrong password and unknown email look the same, and repeated failures lock the account', async () => {
  const { email } = await signIn('student')
  const c = client()
  const wrong = await c.post('/auth/login', { email, password: 'sai-mat-khau-roi' })
  const unknown = await c.post('/auth/login', { email: 'nobody@example.test', password: 'sai-mat-khau-roi' })
  assert.deepEqual([wrong.status, wrong.body], [unknown.status, unknown.body])
  for (let i = 0; i < 9; i++) await c.post('/auth/login', { email, password: 'sai-mat-khau-roi' })
  assert.equal((await c.post('/auth/login', { email, password: PASSWORD })).status, 401)
  await db.query(`update users set locked_until = now() - interval '1 second' where email = $1`, [email])
  assert.equal((await c.post('/auth/login', { email, password: PASSWORD })).status, 204)
})

test('changing the password ends every other session', async () => {
  const user = await signIn('student')
  const other = client()
  await other.post('/auth/login', { email: user.email, password: PASSWORD })
  assert.equal((await user.put('/auth/me/password', { current: 'sai', next: 'mua-thu-ha-noi-88' })).status, 400)
  assert.equal((await user.put('/auth/me/password', { current: PASSWORD, next: 'mua-thu-ha-noi-88' })).status, 204)
  assert.equal((await other.get('/auth/me')).body.user, null)
  assert.equal((await user.get('/auth/me')).body.user.email, user.email)
})

test('logout and expiry end the session on the server', async () => {
  const user = await signIn('student')
  const hashes = await db.query('select token_hash from sessions where user_id = $1', [user.id])
  await user.post('/auth/logout')
  assert.equal((await db.query('select 1 from sessions where token_hash = $1', [hashes[0]!.token_hash])).length, 0)
  const second = await signIn('student')
  await db.query('update sessions set expires_at = now() where user_id = $1', [second.id])
  assert.equal((await second.get('/classes')).status, 401)
})

test('requests from another origin, or without one, are refused', async () => {
  const user = await signIn('student')
  for (const origin of ['https://evil.example', 'null', '']) {
    assert.equal((await user.send('POST', '/auth/logout', {}, { origin })).body.code, 'BAD_ORIGIN')
  }
})

test('a temporary password only opens the change-password screen', async () => {
  const admin = await signIn('admin')
  const { body } = await admin.post('/admin/users', { email: 'new@example.test', name: 'Người Mới', role: 'teacher' })
  const c = client()
  assert.equal((await c.post('/auth/login', { email: 'new@example.test', password: body.password })).status, 204)
  assert.equal((await c.get('/exams')).body.code, 'PASSWORD_CHANGE')
  assert.equal((await c.get('/exams?x=/api/auth/me')).body.code, 'PASSWORD_CHANGE')
  assert.equal((await c.get('/../%61pi/exams')).body.code, 'PASSWORD_CHANGE')
  assert.notEqual((await c.get('/../dang-nhap')).status, 403, 'the page itself must still load')
  assert.equal((await c.put('/auth/me/password', { current: body.password, next: PASSWORD })).status, 204)
  assert.equal((await c.get('/exams')).status, 200)
})

test('security headers forbid inline scripts and framing', async () => {
  const csp = String((await client().get('/health')).headers['content-security-policy'])
  assert.match(csp, /script-src 'self'(;|$)/)
  assert.match(csp, /frame-ancestors 'none'/)
  assert.doesNotMatch(csp, /unsafe/)
})

test('an encoded path does not slip past the origin and session checks', async () => {
  const res = await app.inject({ method: 'POST', url: '/%61pi/auth/login', headers: { origin: 'https://evil.test' }, payload: { email: 'a@example.test', password: PASSWORD } })
  assert.equal(res.json().code, 'BAD_ORIGIN')
})

test('the request limit covers the API but not the page files', async () => {
  const hit = (url: string) => app.inject({ url, remoteAddress: '10.9.8.7' })
  for (let i = 0; i < 601; i++) await hit('/dang-nhap')
  assert.notEqual((await hit('/dang-nhap')).statusCode, 429)
  for (let i = 0; i < 600; i++) await hit('/api/health')
  assert.equal((await hit('/api/health')).statusCode, 429)
})
