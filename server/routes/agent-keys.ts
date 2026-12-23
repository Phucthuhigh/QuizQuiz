import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { allow, audit, badRequest, done, idOf, notFound, userOf, type Ctx } from '../http.ts'
import { hashToken, newToken, verifyPassword } from '../security.ts'

const MAX_KEYS = 10

const createBody = z.object({
  name: z.string().trim().min(1, 'Hãy đặt tên cho kết nối').max(60, 'Tên dài tối đa 60 ký tự'),
  canWrite: z.boolean(),
  days: z.union([z.literal(30), z.literal(90), z.literal(365)]),
  password: z.string().min(1, 'Hãy nhập mật khẩu').max(128),
})

/** Keys that let an AI agent use /api/mcp. Students get none, or an agent could sit their exams. */
export async function agentKeyRoutes(app: FastifyInstance, { db }: Ctx) {
  app.addHook('preHandler', allow('teacher'))

  app.get('/', async (req) =>
    db.query(
      `select id, name, can_write as "canWrite", created_at as "createdAt", expires_at as "expiresAt", last_used_at as "lastUsedAt"
       from agent_keys where user_id = $1 and expires_at > now() order by created_at desc`,
      [userOf(req).id],
    ),
  )

  // Asks for the password: a key outlives the session, so a borrowed session must not be enough to make one.
  app.post('/', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (req, reply) => {
    const user = userOf(req)
    const body = createBody.parse(req.body)
    const [row] = await db.query('select password_hash from users where id = $1', [user.id])
    if (!(await verifyPassword(body.password, row!.password_hash))) throw badRequest('Mật khẩu chưa đúng')
    const key = `qq_${newToken()}`
    await db.tx(async (sql) => {
      await sql.query('select 1 from users where id = $1 for update', [user.id])
      const [count] = await sql.query('select count(*)::int as keys from agent_keys where user_id = $1 and expires_at > now()', [user.id])
      if (count!.keys >= MAX_KEYS) throw badRequest(`Mỗi người có tối đa ${MAX_KEYS} kết nối, hãy ngắt bớt trước`)
      await sql.query(
        `insert into agent_keys (user_id, name, token_hash, can_write, expires_at) values ($1, $2, $3, $4, now() + $5::int * interval '1 day')`,
        [user.id, body.name, hashToken(key), body.canWrite, body.days],
      )
      await audit(sql, req, 'agent.connect', body.name)
    })
    return reply.code(201).send({ key })
  })

  app.delete('/:id', async (req, reply) => {
    const [row] = await db.query('delete from agent_keys where id = $1 and user_id = $2 returning name', [idOf(req), userOf(req).id])
    if (!row) throw notFound('Không tìm thấy kết nối này')
    await audit(db, req, 'agent.disconnect', row.name)
    return done(reply)
  })
}
