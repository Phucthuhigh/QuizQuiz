import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { allow, audit, badRequest, conflict, done, idOf, notFound, userOf, type Ctx } from '../http.ts'
import { hashPassword, newCode } from '../security.ts'
import { emailField, nameField } from './auth.ts'

const role = z.enum(['admin', 'teacher', 'student'])
const listQuery = z.object({
  q: z.string().trim().max(100).default(''),
  role: role.or(z.literal('')).default(''),
  status: z.enum(['active', 'pending', 'disabled', '']).default(''),
  page: z.coerce.number().int().min(1).default(1),
})
const createBody = z.object({ email: emailField, name: nameField, role })
const updateBody = z.object({ name: nameField, role, status: z.enum(['active', 'disabled']) }).partial()
const PAGE = 30

/** Shown once to the admin; the owner must replace it at first login. */
const temporaryPassword = () => `${newCode(5)}-${newCode(5)}-${newCode(5)}`

export async function adminRoutes(app: FastifyInstance, { db }: Ctx) {
  app.addHook('preHandler', allow('admin'))

  app.get('/overview', async () => {
    const [row] = await db.query(
      `select (select count(*)::int from users where role = 'teacher' and status = 'active') as teachers,
              (select count(*)::int from users where role = 'student' and status = 'active') as students,
              (select count(*)::int from users where status = 'pending') as pending,
              (select count(*)::int from classes where not archived) as classes,
              (select count(*)::int from exams) as exams,
              (select count(*)::int from attempts where submitted_at is not null) as attempts,
              (select coalesce(sum(size), 0)::float8 from files) as "storageBytes"`,
    )
    return row
  })

  app.get('/users', async (req) => {
    const { q, role, status, page } = listQuery.parse(req.query)
    const where = `where ($1 = '' or strpos(lower(name), lower($1)) > 0 or strpos(email, lower($1)) > 0)
      and ($2 = '' or role = $2) and ($3 = '' or status = $3)`
    const [count] = await db.query<{ total: number }>(`select count(*)::int as total from users ${where}`, [q, role, status])
    const users = await db.query(
      `select id, email, name, role, status, created_at as "createdAt" from users ${where}
       order by (status = 'pending') desc, created_at desc limit ${PAGE} offset $4`,
      [q, role, status, (page - 1) * PAGE],
    )
    return { users, total: count!.total, pageSize: PAGE }
  })

  app.post('/users', async (req, reply) => {
    const body = createBody.parse(req.body)
    const password = temporaryPassword()
    const [user] = await db.query<{ id: string }>(
      `insert into users (email, name, role, password_hash, must_change_password) values ($1, $2, $3, $4, true)
       on conflict (email) do nothing returning id`,
      [body.email, body.name, body.role, await hashPassword(password)],
    )
    if (!user) throw conflict('Email này đã có tài khoản')
    await audit(db, req, 'user.create', `${body.email} (${body.role})`)
    return reply.code(201).send({ id: user.id, password })
  })

  app.patch('/users/:id', async (req, reply) => {
    const id = idOf(req)
    const body = updateBody.parse(req.body)
    if (id === userOf(req).id && (body.role || body.status)) throw badRequest('Bạn không thể tự đổi vai trò hoặc khoá chính mình')
    const [user] = await db.query<{ email: string }>(
      `update users set name = coalesce($2, name), role = coalesce($3, role), status = coalesce($4, status)
       where id = $1 returning email`,
      [id, body.name ?? null, body.role ?? null, body.status ?? null],
    )
    if (!user) throw notFound()
    if (body.role || body.status) await db.query('delete from sessions where user_id = $1', [id])
    await audit(db, req, 'user.update', `${user.email} ${JSON.stringify(body)}`)
    return done(reply)
  })

  app.post('/users/:id/reset-password', async (req) => {
    const id = idOf(req)
    if (id === userOf(req).id) throw badRequest('Hãy đổi mật khẩu của bạn trong phần Cài đặt')
    const password = temporaryPassword()
    const [user] = await db.query<{ email: string }>(
      `update users set password_hash = $2, must_change_password = true, failed_logins = 0, locked_until = null
       where id = $1 returning email`,
      [id, await hashPassword(password)],
    )
    if (!user) throw notFound()
    await db.query('delete from sessions where user_id = $1', [id])
    await audit(db, req, 'user.reset_password', user.email)
    return { password }
  })

  app.get('/audit', async (req) => {
    const { page } = listQuery.pick({ page: true }).parse(req.query)
    const [count] = await db.query<{ total: number }>('select count(*)::int as total from audit_log')
    const entries = await db.query(
      `select a.id::text, a.at, a.action, a.target, a.ip, u.name as actor from audit_log a
       left join users u on u.id = a.actor_id order by a.id desc limit ${PAGE} offset $1`,
      [(page - 1) * PAGE],
    )
    return { entries, total: count!.total, pageSize: PAGE }
  })
}
