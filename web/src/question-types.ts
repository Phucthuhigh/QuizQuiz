import type { QuestionType } from './api.ts'

export const typeNames: Record<QuestionType, string> = { single: 'Trắc nghiệm', truefalse: 'Đúng/Sai', short: 'Trả lời ngắn', essay: 'Tự luận' }
export const letters = 'ABCDEF'
export const statementLetters = 'abcd'
const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']

export type Section<Q> = { title: string; type: QuestionType; items: { question: Q; number: number }[] }

/** Splits an exam into parts the way printed papers do: a new part whenever the question type changes. */
export function sectionsOf<Q extends { type: QuestionType }>(questions: Q[]): Section<Q>[] {
  const sections: Section<Q>[] = []
  for (const question of questions) {
    let section = sections.at(-1)
    if (section?.type !== question.type) {
      section = { title: `Phần ${roman[sections.length] ?? sections.length + 1}. ${typeNames[question.type]}`, type: question.type, items: [] }
      sections.push(section)
    }
    section.items.push({ question, number: section.items.length + 1 })
  }
  return sections
}
