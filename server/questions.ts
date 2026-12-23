import { z } from 'zod'

const base = {
  id: z.uuid(),
  body: z.string().max(5000, 'Nội dung câu hỏi quá dài'),
  imageId: z.uuid().nullable(),
  points: z.number().min(0).max(100),
  explanation: z.string().max(5000, 'Lời giải quá dài'),
}
const option = z.string().max(1000, 'Phương án quá dài')

export const question = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('single'), options: z.array(option).min(2).max(6), answer: z.number().int().min(0).max(5).nullable() }),
  z.object({
    ...base,
    type: z.literal('truefalse'),
    options: z.array(option).length(4),
    answer: z.array(z.boolean().nullable()).length(4),
  }),
  z.object({ ...base, type: z.literal('short'), answer: z.array(z.string().trim().max(50)).max(10) }),
  z.object({ ...base, type: z.literal('essay') }),
])

export const questionList = z
  .array(question)
  .max(200, 'Một đề có tối đa 200 câu')
  .refine((list) => new Set(list.map((q) => q.id)).size === list.length, 'Có hai câu hỏi trùng mã')

export type Question = z.infer<typeof question>
export type QuestionType = Question['type']

/** What a student has entered for one question. Option indexes refer to the teacher's order. */
export type EssayAnswer = { text: string; files: string[] }
export type Answer = number | null | (boolean | null)[] | string | EssayAnswer
export type Answers = Record<string, Answer>

/** Order in which one attempt shows questions and single-choice options. */
export type Layout = { id: string; options?: number[] }[]

const answerSchemas = {
  single: z.number().int().min(0).max(5).nullable(),
  truefalse: z.array(z.boolean().nullable()).length(4),
  short: z.string().max(50),
  essay: z.object({ text: z.string().max(20000), files: z.array(z.uuid()).max(10) }),
} satisfies Record<QuestionType, z.ZodType>

/** Keeps only answers that match a question in the exam. */
export function cleanAnswers(questions: Question[], raw: Record<string, unknown>): Answers {
  const clean: Answers = {}
  for (const q of questions) {
    const parsed = answerSchemas[q.type].safeParse(raw[q.id])
    if (parsed.success) clean[q.id] = parsed.data as Answer
  }
  return clean
}

/** First thing that stops an exam from being handed out, or null. */
export function examProblem(questions: Question[]): string | null {
  if (!questions.length) return 'Đề chưa có câu hỏi nào'
  for (const [i, q] of questions.entries()) {
    const label = `Câu ${i + 1}`
    if (!q.body.trim() && !q.imageId) return `${label} chưa có nội dung`
    if (q.type === 'single') {
      if (q.options.some((o) => !o.trim())) return `${label} còn phương án trống`
      if (q.answer === null || q.answer >= q.options.length) return `${label} chưa chọn đáp án đúng`
    }
    if (q.type === 'truefalse') {
      if (q.options.some((o) => !o.trim())) return `${label} còn ý trống`
      if (q.answer.includes(null)) return `${label} chưa chọn đủ Đúng/Sai cho 4 ý`
    }
    if (q.type === 'short' && !q.answer.some((a) => a.trim())) return `${label} chưa có đáp án`
  }
  return null
}

function shuffled<T>(items: T[]): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j]!, copy[i]!]
  }
  return copy
}

/** Shuffles inside each run of same-type questions, so the parts of the exam stay in place. */
export function makeLayout(questions: Question[], shuffle: boolean): Layout {
  const runs: Question[][] = []
  for (const q of questions) {
    const run = runs.at(-1)
    if (run && run[0]!.type === q.type) run.push(q)
    else runs.push([q])
  }
  return runs
    .flatMap((run) => (shuffle ? shuffled(run) : run))
    .map((q) => {
      if (q.type !== 'single') return { id: q.id }
      const order = q.options.map((_, i) => i)
      return { id: q.id, options: shuffle ? shuffled(order) : order }
    })
}

const round = (n: number) => Math.round(n * 100) / 100

function normalise(text: string): string {
  return text.replace(/\s+/g, '').replace(/[−–]/g, '-').replace(',', '.').replace(/^\+/, '').toLowerCase()
}

function sameShortAnswer(given: string, accepted: string): boolean {
  const a = normalise(given)
  const b = normalise(accepted)
  if (!a || !b) return false
  const decimal = /^-?\d+(\.\d+)?$/
  return a === b || (decimal.test(a) && decimal.test(b) && Number(a) === Number(b))
}

/** Share of the points for 0–4 correct statements, from the national exam's marking rule. */
const trueFalseShare = [0, 0.1, 0.25, 0.5, 1]

/** Points for one answer, or null when a teacher has to mark it. */
export function gradeQuestion(q: Question, answer: Answer | undefined): number | null {
  if (q.type === 'essay') {
    const essay = answer as EssayAnswer | undefined
    return essay && (essay.text.trim() || essay.files.length) ? null : 0
  }
  if (answer === undefined || answer === null) return 0
  if (q.type === 'single') return answer === q.answer ? q.points : 0
  if (q.type === 'short') return q.answer.some((a) => sameShortAnswer(answer as string, a)) ? q.points : 0
  const given = answer as (boolean | null)[]
  const right = q.answer.filter((a, i) => a !== null && a === given[i]).length
  return round(q.points * trueFalseShare[right]!)
}

/** Single choice: how many picked each option. True/false: how many got each statement right. */
export function countChoices(q: Question, answers: Answers[]): number[] | undefined {
  if (q.type === 'single') return q.options.map((_, i) => answers.filter((a) => a[q.id] === i).length)
  if (q.type === 'truefalse') return q.answer.map((key, i) => answers.filter((a) => (a[q.id] as (boolean | null)[] | undefined)?.[i] === key).length)
}

export type Mark = { points: number; comment: string }

export function gradeAttempt(questions: Question[], answers: Answers, marks: Record<string, Mark>) {
  const points: Record<string, number | null> = {}
  for (const q of questions) {
    const auto = gradeQuestion(q, answers[q.id])
    points[q.id] = auto === null && marks[q.id] ? Math.min(marks[q.id]!.points, q.points) : auto
  }
  const values = Object.values(points)
  return {
    points,
    score: round(values.reduce<number>((sum, p) => sum + (p ?? 0), 0)),
    maxScore: round(questions.reduce((sum, q) => sum + q.points, 0)),
    needsGrading: values.includes(null),
  }
}
