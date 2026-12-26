import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { after } from 'node:test'
import type { InjectOptions } from 'fastify'
import { buildApp } from '../server/app.ts'
import type { Config } from '../server/config.ts'
import { openDb } from '../server/db.ts'
import type { Role } from '../server/http.ts'
import type { Question } from '../server/questions.ts'
import { hashPassword } from '../server/security.ts'

export const PASSWORD = 'hoa-phuong-do-2026'
const origin = 'http://localhost'

export async function startApp(extra: Partial<Config> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'quizquiz-'))
  const db = await openDb({ url: process.env.TEST_DATABASE_URL })
  const config = { production: false, host: '', port: 0, origin, databaseUrl: '', dataDir, trustProxy: '', logger: false, ...extra }
  const app = await buildApp({ db, config })
  after(async () => {
    await app.close()
    await db.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  const passwordHash = await hashPassword(PASSWORD)

  /** A browser-like client that keeps its session cookie. */
  function client() {
    let cookie = ''
    const send = async (method: InjectOptions['method'], url: string, body?: object, headers: Record<string, string> = {}) => {
      const res = await app.inject({
        method,
        url: `/api${url}`,
        headers: { origin, cookie, ...headers },
        ...(body && { payload: body }),
      })
      const set = res.cookies.find((c) => c.name === 'session')
      if (set) cookie = set.value ? `session=${set.value}` : ''
      return { status: res.statusCode, headers: res.headers, raw: res.body, body: res.body && res.headers['content-type']?.includes('json') ? res.json() : null }
    }
    return {
      send,
      get: (url: string) => send('GET', url),
      post: (url: string, body: object = {}) => send('POST', url, body),
      put: (url: string, body: object) => send('PUT', url, body),
      patch: (url: string, body: object) => send('PATCH', url, body),
      del: (url: string) => send('DELETE', url),
      upload: (name: string, content: Buffer) =>
        send('POST', '/files', content, { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) }),
    }
  }

  async function signIn(role: Role, email = `${role}-${randomUUID().slice(0, 8)}@example.test`) {
    const [user] = await db.query<{ id: string }>('insert into users (email, name, role, password_hash) values ($1, $2, $3, $4) returning id', [
      email, `Test ${role}`, role, passwordHash,
    ])
    const c = client()
    const res = await c.post('/auth/login', { email, password: PASSWORD })
    if (res.status !== 204) throw new Error(`login failed: ${res.raw}`)
    return { ...c, id: user!.id, email }
  }
  return { app, db, config, client, signIn }
}

const base = { imageId: null, explanation: 'BÍ MẬT lời giải' }
export function sampleQuestions(): Question[] {
  return [
    { ...base, id: randomUUID(), type: 'single', body: '1 + 1?', options: ['1', '2', '3', '4'], answer: 1, points: 3 },
    { ...base, id: randomUUID(), type: 'truefalse', body: 'Xét', options: ['a', 'b', 'c', 'd'], answer: [true, false, true, false], points: 4 },
    { ...base, id: randomUUID(), type: 'short', body: 'x?', answer: ['7,54'], points: 3 },
  ]
}

export const examBody = (questions = sampleQuestions()) => ({ title: 'Đề thử', subject: 'Toán', grade: 12, description: '', questions })

export const settings = {
  opensAt: null as string | null,
  closesAt: null as string | null,
  durationMin: 90 as number | null,
  maxAttempts: 1 as number | null,
  shuffle: false,
  reveal: 'answers' as string,
}

type Client = Awaited<ReturnType<Awaited<ReturnType<typeof startApp>>['signIn']>>

/** A teacher with one class, one exam and one assignment, plus a student in the class. */
export async function classroom(signIn: (role: Role) => Promise<Client>, over: Partial<typeof settings> = {}, questions = sampleQuestions()) {
  const teacher = await signIn('teacher')
  const student = await signIn('student')
  const classId = (await teacher.post('/classes', { name: '12A', subject: 'Toán', grade: 12, description: '' })).body.id as string
  const { joinCode } = (await teacher.get(`/classes/${classId}`)).body
  await student.post('/classes/join', { code: joinCode })
  await teacher.post(`/classes/${classId}/members`, { studentIds: [student.id] })
  const examId = (await teacher.post('/exams', examBody(questions))).body.id as string
  const assigned = await teacher.post('/assignments', { examId, classIds: [classId], ...settings, ...over })
  const assignmentId = assigned.body.ids[0] as string
  return { teacher, student, classId, joinCode, examId, assignmentId, questions }
}

/** The smallest files the upload check accepts. */
export const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(64)])
export const PDF = Buffer.from('%PDF-1.7 bài giảng')
