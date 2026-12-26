import { existsSync } from 'node:fs'
import { join } from 'node:path'
import cookie from '@fastify/cookie'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import Fastify from 'fastify'
import { ZodError } from 'zod'
import { audit, forbidden, HttpError, type Ctx, type User } from './http.ts'
import { adminRoutes } from './routes/admin.ts'
import { agentKeyRoutes } from './routes/agent-keys.ts'
import { assignmentRoutes } from './routes/assignments.ts'
import { attemptRoutes } from './routes/attempts.ts'
import { authRoutes, cookieName } from './routes/auth.ts'
import { classRoutes } from './routes/classes.ts'
import { examRoutes } from './routes/exams.ts'
import { fileRoutes } from './routes/files.ts'
import { homeworkRoutes } from './routes/homework.ts'
import { materialRoutes } from './routes/materials.ts'
import { mcpRoutes, type UploadPasses } from './routes/mcp.ts'
import { hashToken, newToken } from './security.ts'

const dist = join(import.meta.dirname, '../dist')
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS'])
const allowedBeforePasswordChange = new Set(['/api/auth/me', '/api/auth/me/password', '/api/auth/logout'])

export async function buildApp(ctx: Ctx) {
  const { db, config } = ctx
  const app = Fastify({ logger: config.logger, trustProxy: config.trustProxy || false })

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        fontSrc: ["'self'"],
        imgSrc: ["'self'", 'blob:'],
        connectSrc: ["'self'"],
        manifestSrc: ["'self'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    referrerPolicy: { policy: 'same-origin' },
    strictTransportSecurity: config.production && { maxAge: 31536000, includeSubDomains: true },
  })
  await app.register(cookie)

  app.decorateRequest('user', null)
  app.decorateRequest('sessionHash', null)
  app.decorateRequest('agent', null)
  // Proves that a request comes from our own MCP tools. An agent key alone opens nothing but /api/mcp.
  const passCode = newToken()
  // Short-lived passes that let an agent send files with a plain HTTP request instead of through its model.
  // shortcut: kept in memory, move to the database when more than one server process runs.
  const uploads: UploadPasses = new Map()

  app.addHook('onRequest', async (req, reply) => {
    // The matched route, never the raw URL: "/%61pi/exams" reaches the same handler as "/api/exams".
    const route = req.routeOptions.url ?? ''
    if (!route.startsWith('/api/')) return
    reply.header('cache-control', 'no-store')

    const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1]
    const pass = route === '/api/files' && req.method === 'POST' && bearer ? uploads.get(hashToken(bearer)) : undefined
    const uploading = pass !== undefined && pass.expiresAt > Date.now()
    // The pass stands for the key that asked for it, so removing the key also stops the upload.
    const key = uploading ? pass.key : bearer

    // CSRF: browsers send Origin on every state-changing request, and scripts cannot forge it.
    // Agents are not browsers and send none; their key is never attached by a browser on its own.
    if (!safeMethods.has(req.method) && !(key && !req.headers.origin)) {
      const expected = config.origin || `${req.protocol}://${req.host}`
      if (req.headers.origin !== expected) throw new HttpError(403, 'Yêu cầu đến từ trang khác nên bị chặn', 'BAD_ORIGIN')
    }

    if (key) {
      if (route !== '/api/mcp' && !uploading && req.headers['x-agent-call'] !== passCode) return
      const [found] = await db.query<{ user: User; id: string; name: string; canWrite: boolean; stale: boolean }>(
        `select k.id, k.name, k.can_write as "canWrite", coalesce(k.last_used_at < now() - interval '1 minute', true) as stale,
           jsonb_build_object('id', u.id, 'email', u.email, 'name', u.name, 'role', u.role, 'prefs', u.prefs, 'mustChangePassword', false) as user
         from agent_keys k join users u on u.id = k.user_id
         where k.token_hash = $1 and k.expires_at > now() and u.status = 'active' and not u.must_change_password and u.role <> 'student'`,
        [hashToken(key)],
      )
      if (!found) return
      req.user = found.user
      req.agent = found
      if (found.stale) await db.query('update agent_keys set last_used_at = now() where id = $1', [found.id])
      if (route !== '/api/mcp' && !safeMethods.has(req.method)) {
        if (!found.canWrite) throw forbidden('Kết nối này chỉ được xem')
        await audit(db, req, 'agent.write', `${found.name}: ${req.method} ${req.url}`)
      }
      return
    }

    const token = req.cookies[cookieName(config.production)]
    if (!token) return
    const hash = hashToken(token)
    const [user] = await db.query<User>(
      `select u.id, u.email, u.name, u.role, u.prefs, u.must_change_password as "mustChangePassword"
       from sessions s join users u on u.id = s.user_id
       where s.token_hash = $1 and s.expires_at > now() and u.status = 'active'`,
      [hash],
    )
    if (!user) return
    req.user = user
    req.sessionHash = hash
    if (user.mustChangePassword && !allowedBeforePasswordChange.has(route)) {
      throw new HttpError(403, 'Hãy đổi mật khẩu tạm trước khi tiếp tục', 'PASSWORD_CHANGE')
    }
  })

  // Registered after the session hook so signed-in users are counted one by one, not per school IP.
  await app.register(rateLimit, {
    max: 600,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.user?.id ?? req.ip,
    // A whole class behind one school IP opens the page at once, so the static files are not counted.
    allowList: (req) => !req.routeOptions.url?.startsWith('/api/'),
    errorResponseBuilder: () => new HttpError(429, 'Bạn thao tác quá nhanh, hãy đợi một chút rồi thử lại', 'RATE_LIMIT'),
  })

  app.setErrorHandler((error: Error & { statusCode?: number }, req, reply) => {
    if (error instanceof HttpError) return reply.code(error.status).send({ code: error.code, message: error.message })
    if (error instanceof ZodError) {
      const issue = error.issues[0]!
      return reply.code(400).send({ code: 'INVALID', message: issue.message, path: issue.path })
    }
    if (error.statusCode && error.statusCode < 500) {
      const message = error.statusCode === 413 ? 'Dữ liệu gửi lên quá lớn' : 'Yêu cầu không hợp lệ'
      return reply.code(error.statusCode).send({ code: 'BAD_REQUEST', message })
    }
    req.log.error(error)
    return reply.code(500).send({ code: 'INTERNAL', message: 'Máy chủ gặp lỗi, hãy thử lại sau ít phút' })
  })

  app.get('/api/health', async () => {
    await db.query('select 1')
    return { ok: true }
  })
  await app.register((a) => authRoutes(a, ctx), { prefix: '/api/auth' })
  await app.register((a) => adminRoutes(a, ctx), { prefix: '/api/admin' })
  await app.register((a) => classRoutes(a, ctx), { prefix: '/api/classes' })
  await app.register((a) => examRoutes(a, ctx), { prefix: '/api/exams' })
  await app.register((a) => assignmentRoutes(a, ctx), { prefix: '/api/assignments' })
  await app.register((a) => homeworkRoutes(a, ctx), { prefix: '/api/homework' })
  await app.register((a) => attemptRoutes(a, ctx), { prefix: '/api/attempts' })
  await app.register((a) => materialRoutes(a, ctx), { prefix: '/api/materials' })
  await app.register((a) => fileRoutes(a, ctx), { prefix: '/api/files' })
  await app.register((a) => agentKeyRoutes(a, ctx), { prefix: '/api/agent-keys' })
  await app.register((a) => mcpRoutes(a, { passCode, uploads, origin: config.origin }), { prefix: '/api/mcp' })

  const hasWeb = existsSync(dist)
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: dist,
      setHeaders: (reply, path) => {
        // Vite puts a content hash in every name under assets/.
        const hashed = /[\\/]assets[\\/]/.test(path)
        reply.header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache')
      },
    })
  }
  app.setNotFoundHandler((req, reply) => {
    if (hasWeb && req.method === 'GET' && !/^\/(api|assets)\//.test(req.url)) return reply.sendFile('index.html')
    return reply.code(404).send({ code: 'NOT_FOUND', message: 'Không tìm thấy nội dung này' })
  })
  return app
}
