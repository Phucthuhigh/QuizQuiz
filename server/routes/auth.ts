import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { audit, badRequest, conflict, done, HttpError, signedIn, userOf, type Ctx, type User } from '../http.ts'
import { hashPassword, hashToken, newToken, passwordProblem, verifyPassword } from '../security.ts'

const SESSION_DAYS = 7
const MAX_FAILURES = 10

export const emailField = z.string().trim().toLowerCase().max(254).pipe(z.email('Email chưa đúng định dạng'))
export const nameField = z.string().trim().min(2, 'Tên cần ít nhất 2 ký tự').max(80, 'Tên dài tối đa 80 ký tự')
const passwordField = z.string().min(1, 'Hãy nhập mật khẩu').max(128, 'Mật khẩu dài tối đa 128 ký tự')

const registerBody = z.object({ email: emailField, name: nameField, password: passwordField, role: z.enum(['student', 'teacher']) })
const loginBody = z.object({ email: emailField, password: passwordField })
const passwordBody = z.object({ current: passwordField, next: passwordField })

const prefsBody = z.object({
  hue: z.number().min(0).max(360),
  mode: z.enum(['light', 'dark', 'auto']),
  background: z.enum(['mist', 'bubbles', 'desk', 'aurora', 'plain', 'image']),
  imageId: z.uuid().nullable(),
  veil: z.number().min(0).max(90),
  corners: z.enum(['soft', 'crisp']),
  textSize: z.enum(['normal', 'large']),
})
export type Prefs = z.infer<typeof prefsBody>

export const cookieName = (production: boolean) => (production ? '__Host-session' : 'session')

export async function authRoutes(app: FastifyInstance, { db, config }: Ctx) {
  // Verified when the email is unknown, so both cases take the same time.
  const decoyHash = await hashPassword(newToken())
  const cookie = { path: '/', httpOnly: true, sameSite: 'lax', secure: config.production } as const

  async function startSession(reply: FastifyReply, userId: string) {
    const token = newToken()
    const expires = new Date(Date.now() + SESSION_DAYS * 864e5)
    await db.query('insert into sessions (token_hash, user_id, expires_at) values ($1, $2, $3)', [hashToken(token), userId, expires])
    reply.setCookie(cookieName(config.production), token, { ...cookie, expires })
  }

  // Limits are per IP and leave room for a whole classroom behind one school address.
  app.post('/register', { config: { rateLimit: { max: 100, timeWindow: '1 hour' } } }, async (req, reply) => {
    const body = registerBody.parse(req.body)
    const problem = passwordProblem(body.password, body.email)
    if (problem) throw badRequest(problem)
    const pending = body.role === 'teacher'
    const [user] = await db.query<{ id: string }>(
      `insert into users (email, name, role, status, password_hash) values ($1, $2, $3, $4, $5)
       on conflict (email) do nothing returning id`,
      [body.email, body.name, body.role, pending ? 'pending' : 'active', await hashPassword(body.password)],
    )
    if (!user) throw conflict('Email này đã có tài khoản, hãy đăng nhập')
    await audit(db, req, 'user.register', body.role, user.id)
    if (!pending) await startSession(reply, user.id)
    return reply.code(201).send({ pending })
  })

  app.post('/login', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = loginBody.parse(req.body)
    const [user] = await db.query(
      'select id, status, password_hash, locked_until > now() as locked from users where email = $1',
      [body.email],
    )
    const valid = await verifyPassword(body.password, user?.password_hash ?? decoyHash)
    if (!user || user.locked || !valid) {
      if (user && !user.locked) {
        await db.query(
          `update users set failed_logins = case when failed_logins + 1 >= $2 then 0 else failed_logins + 1 end,
             locked_until = case when failed_logins + 1 >= $2 then now() + interval '15 minutes' end
           where id = $1`,
          [user.id, MAX_FAILURES],
        )
      }
      if (user) await audit(db, req, 'login.fail', '', user.id)
      // One message for every case, so it reveals neither accounts nor locks.
      throw new HttpError(401, 'Email hoặc mật khẩu chưa đúng. Sai nhiều lần sẽ bị khoá 15 phút.', 'BAD_LOGIN')
    }
    if (user.status === 'pending') throw new HttpError(403, 'Tài khoản giáo viên đang chờ quản trị viên duyệt', 'PENDING')
    if (user.status === 'disabled') throw new HttpError(403, 'Tài khoản đã bị khoá, hãy liên hệ quản trị viên', 'DISABLED')
    await db.query('update users set failed_logins = 0, locked_until = null where id = $1', [user.id])
    await startSession(reply, user.id)
    await audit(db, req, 'login', '', user.id)
    return done(reply)
  })

  app.post('/logout', { preHandler: signedIn }, async (req, reply) => {
    await db.query('delete from sessions where token_hash = $1', [req.sessionHash])
    reply.clearCookie(cookieName(config.production), cookie)
    return done(reply)
  })

  app.get('/me', async (req): Promise<{ user: User | null }> => ({ user: req.user }))

  app.patch('/me', { preHandler: signedIn }, async (req, reply) => {
    const { name } = z.object({ name: nameField }).parse(req.body)
    await db.query('update users set name = $2 where id = $1', [userOf(req).id, name])
    return done(reply)
  })

  app.put('/me/prefs', { preHandler: signedIn }, async (req, reply) => {
    const prefs = prefsBody.parse(req.body)
    const user = userOf(req)
    if (prefs.imageId) {
      const [file] = await db.query(`select 1 from files where id = $1 and owner_id = $2 and mime like 'image/%'`, [prefs.imageId, user.id])
      if (!file) throw badRequest('Không tìm thấy ảnh nền này')
    }
    await db.query('update users set prefs = $2::jsonb where id = $1', [user.id, JSON.stringify(prefs)])
    return done(reply)
  })

  app.put('/me/password', { preHandler: signedIn, config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (req, reply) => {
    const user = userOf(req)
    const body = passwordBody.parse(req.body)
    const [row] = await db.query('select password_hash from users where id = $1', [user.id])
    if (!(await verifyPassword(body.current, row!.password_hash))) throw badRequest('Mật khẩu hiện tại chưa đúng')
    if (body.current === body.next) throw badRequest('Mật khẩu mới phải khác mật khẩu hiện tại')
    const problem = passwordProblem(body.next, user.email)
    if (problem) throw badRequest(problem)
    const hash = await hashPassword(body.next)
    await db.tx(async (sql) => {
      await sql.query('update users set password_hash = $2, must_change_password = false where id = $1', [user.id, hash])
      await sql.query('delete from sessions where user_id = $1', [user.id])
      await audit(sql, req, 'password.change')
    })
    await startSession(reply, user.id)
    return done(reply)
  })

  app.delete('/me/sessions', { preHandler: signedIn }, async (req, reply) => {
    await db.query('delete from sessions where user_id = $1 and token_hash <> $2', [userOf(req).id, req.sessionHash])
    return done(reply)
  })
}
