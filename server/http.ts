import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Config } from './config.ts'
import type { Db, Sql } from './db.ts'

export type Role = 'admin' | 'teacher' | 'student'

export type User = {
  id: string
  email: string
  name: string
  role: Role
  mustChangePassword: boolean
  prefs: Record<string, unknown>
}

export type Ctx = { db: Db; config: Config }

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null
    sessionHash: string | null
    /** Set when an AI agent's key made the request. */
    agent: { name: string; canWrite: boolean } | null
  }
}

export class HttpError extends Error {
  status: number
  code: string
  constructor(status: number, message: string, code = 'ERROR') {
    super(message)
    this.status = status
    this.code = code
  }
}

export const badRequest = (message: string) => new HttpError(400, message)
export const forbidden = (message = 'Bạn không có quyền làm việc này') => new HttpError(403, message)
/** Also used when a row exists but the caller may not know that. */
export const notFound = (message = 'Không tìm thấy nội dung này') => new HttpError(404, message)
export const conflict = (message: string) => new HttpError(409, message)

export function userOf(req: FastifyRequest): User {
  if (!req.user) throw new HttpError(401, 'Bạn cần đăng nhập', 'UNAUTHENTICATED')
  return req.user
}

/** preHandler that admits only the given roles. Admin always passes. */
export const allow = (...roles: Role[]) => async (req: FastifyRequest) => {
  const user = userOf(req)
  if (user.role !== 'admin' && !roles.includes(user.role)) throw forbidden()
}

export const signedIn = async (req: FastifyRequest) => void userOf(req)

const idParams = z.object({ id: z.uuid() })
export function idOf(req: FastifyRequest): string {
  const parsed = idParams.safeParse(req.params)
  if (!parsed.success) throw notFound()
  return parsed.data.id
}

export async function audit(sql: Sql, req: FastifyRequest, action: string, target = '', actorId = req.user?.id ?? null) {
  await sql.query('insert into audit_log (actor_id, action, target, ip) values ($1, $2, $3, $4)', [actorId, action, target, req.ip])
}

/** Ends every way into an account: signed-in devices and connected agents. */
export async function revokeAccess(sql: Sql, userId: string) {
  await sql.query('delete from sessions where user_id = $1', [userId])
  await sql.query('delete from agent_keys where user_id = $1', [userId])
}

export const done = (reply: FastifyReply) => reply.code(204).send()
