import type { Answers, Mark, Question, QuestionType } from '../../server/questions.ts'
import type { Prefs } from '../../server/routes/auth.ts'
import type { Reveal } from '../../server/routes/assignments.ts'

export type { Answers, Mark, Prefs, Question, QuestionType, Reveal }

export type Role = 'admin' | 'teacher' | 'student'
export type User = { id: string; email: string; name: string; role: Role; mustChangePassword: boolean; prefs: Partial<Prefs> }
export type ClassInfo = {
  id: string; name: string; subject: string; grade: number; description: string; archived: boolean; teacher: string; students: number
  /** Only for a student: asked to join, not let in yet. */
  pending?: boolean
  /** Only for the class's teachers. */
  joinCode?: string; waiting?: number
}
export type ClassDetail = ClassInfo & {
  posts: Post[]; isOwner: boolean; teachers?: { id: string; name: string; email: string; owner: boolean }[]
}
export type Post = { id: string; body: string; createdAt: string; author: string }
export type Gradebook = {
  students: { id: string; name: string; email: string; joinedAt: string }[]
  requests: { id: string; name: string; email: string; requestedAt: string }[]
  assignments: { id: string; title: string }[]
  scores: { assignmentId: string; studentId: string; score: number; maxScore: number }[]
}
export type ExamInfo = { id: string; title: string; subject: string; grade: number; updatedAt: string; owner: string; questions: number; assignments: number }
export type Exam = { id: string; title: string; subject: string; grade: number; description: string; questions: Question[]; hasAttempts: boolean }
export type AssignmentSettings = {
  opensAt: string | null; closesAt: string | null; durationMin: number | null; maxAttempts: number | null; shuffle: boolean; reveal: Reveal
}
type AssignmentBase = Omit<AssignmentSettings, 'shuffle'> & {
  id: string; code: string; createdAt: string; classId: string | null; className: string | null; title: string; subject: string; questions: number
}
export type StudentAssignment = AssignmentBase & {
  attemptsUsed: number; openAttemptId: string | null; lastAttemptId: string | null; bestScore: number | null; maxScore: number
}
export type TeacherAssignment = AssignmentBase & { examId: string; shuffle: boolean; owner: string; students: number; submitted: number; toGrade: number }
export type Intro = StudentAssignment & { description: string }
export type AttemptRow = {
  id: string; studentId: string; name: string; email: string; className: string | null; startedAt: string; submittedAt: string | null
  score: number | null; maxScore: number | null; points: Record<string, number | null>; needsGrading: boolean; leaves: number
}
export type ResultSet = {
  /** choices: picks per option (single) or right answers per statement (truefalse) */
  questionList: { id: string; type: QuestionType; points: number; body: string; choices?: number[]; answer?: number | null }[]
  attempts: AttemptRow[]
}
export type ExamResults = ResultSet & { id: string; title: string }
export type Results = AssignmentBase & ResultSet & {
  examId: string; shuffle: boolean; ownsExam: boolean; canEdit: boolean
  missing: { id: string; name: string; email: string }[]
}
/** A question as an attempt shows it: the key and explanation exist only once released. */
type Paper<Q> = Q extends { answer: infer A } ? Omit<Q, 'answer' | 'explanation'> & { answer?: A; explanation?: string; order?: number[] }
  : Q extends object ? Omit<Q, 'explanation'> & { explanation?: string } : never
export type PaperQuestion = Paper<Question>
export type Attempt = {
  id: string; title: string; student: string; assignmentId: string; code: string; reveal: Reveal; closesAt: string | null
  startedAt: string; submittedAt: string | null; remainingMs: number | null; questions: PaperQuestion[]; answers: Answers
  score?: number; maxScore?: number; needsGrading?: boolean; points?: Record<string, number | null>; marks?: Record<string, Mark>
  leaves?: number; canGrade?: boolean
}
export type Material = {
  id: string; title: string; description: string; subject: string; topic: string; url: string | null; createdAt: string; owner: string; canEdit: boolean
  fileId: string | null; fileName: string | null; mime: string | null; size: number | null; classes: { id: string; name: string }[]
}
export type FileInfo = { id: string; name: string; mime: string; size: number }
export type Homework = {
  id: string; title: string; body: string; dueAt: string | null; allowLate: boolean; createdAt: string; classId: string; className: string; subject: string
}
export type HomeworkWork = {
  files: FileInfo[]; note: string; submittedAt: string | null; redo: boolean; score: number | null; comment: string; gradedAt: string | null
}
/** pages: files in the student's draft or finished work. */
export type StudentHomework = Homework & Omit<HomeworkWork, 'files'> & { late: boolean; canEdit: boolean; pages: number }
export type TeacherHomework = Homework & { students: number; submitted: number; toGrade: number }
export type HomeworkDetails = Homework & { files: FileInfo[]; canEdit: boolean; work: HomeworkWork | null }
export type HomeworkOfTeacher = Homework & {
  files: FileInfo[]; canEdit: boolean
  works: (HomeworkWork & { studentId: string; name: string; submittedAt: string; late: boolean })[]
  missing: { id: string; name: string; redo: boolean }[]
}
export type Account = { id: string; email: string; name: string; role: Role; status: 'active' | 'pending' | 'disabled'; createdAt: string }
export type Paged<K extends string, T> = Record<K, T[]> & { total: number; pageSize: number }
export type AuditEntry = { id: string; at: string; action: string; target: string; ip: string; actor: string | null }
export type AgentKey = { id: string; name: string; canWrite: boolean; createdAt: string; expiresAt: string; lastUsedAt: string | null }
export type Overview = { teachers: number; students: number; pending: number; classes: number; exams: number; attempts: number; storageBytes: number }

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function request<T>(method: string, path: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, { method, ...init })
  } catch {
    throw new ApiError(0, 'OFFLINE', 'Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại.')
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null
  if (!res.ok) throw new ApiError(res.status, data?.code ?? 'ERROR', data?.message ?? 'Máy chủ gặp lỗi, hãy thử lại sau ít phút')
  return data as T
}

const withBody = (method: string) => <T = null>(path: string, body: unknown = {}, init: RequestInit = {}) =>
  request<T>(method, path, { ...init, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: withBody('POST'),
  put: withBody('PUT'),
  patch: withBody('PATCH'),
  del: (path: string) => request<null>('DELETE', path),
}

export const MAX_UPLOAD_MB = 25

export function uploadFile(file: File): Promise<FileInfo> {
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) throw new ApiError(413, 'TOO_LARGE', `Tệp lớn quá ${MAX_UPLOAD_MB} MB`)
  return request('POST', '/files', {
    headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) },
    body: file,
  })
}

export const fileUrl = (id: string) => `/api/files/${id}`
