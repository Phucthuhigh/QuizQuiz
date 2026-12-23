import type { Question } from '../../../server/questions.ts'

/** Marks where a picture sits in the text; the number is its index among the imported pictures. */
export const pictureMark = (index: number) => `[[hình ${index}]]`
const picturePattern = /\[\[hình (\d+)\]\]/g

export type Parsed = { questions: Question[]; pictures: (number | null)[]; warnings: string[] }

const defaultPoints = { single: 0.25, truefalse: 1, short: 0.5, essay: 1 }
const cauPattern = /^\s*(?:Câu|Bài)\s+\d+\s*[.:)]?\s*/i

/** Finds "A. … B. … C. …" in order. A "*" before a label marks the correct one. */
function splitOptions(text: string, labels: string, mark: '.' | ')') {
  const found: { start: number; from: number; correct: boolean }[] = []
  let at = 0
  for (const label of labels) {
    const gap = found.length ? '\\s' : '\\n|\\t'
    const pattern = new RegExp(`(?:^|${gap})\\s*(\\*?)${label}\\${mark}(?=\\s|\\$|$)`, 'g')
    pattern.lastIndex = at
    const match = pattern.exec(text)
    if (!match) break
    at = pattern.lastIndex
    found.push({ start: match.index, from: at, correct: match[1] === '*' })
  }
  if (found.length < 2) return null
  return {
    body: text.slice(0, found[0]!.start).trim(),
    options: found.map((f, i) => text.slice(f.from, found[i + 1]?.start).trim()),
    correct: found.map((f) => f.correct),
  }
}

function parseQuestion(raw: string, label: string, warnings: string[]): { question: Question; picture: number | null } {
  const pictures = [...raw.matchAll(picturePattern)].map((m) => Number(m[1]))
  if (pictures.length > 1) warnings.push(`${label} có ${pictures.length} hình, chỉ giữ hình đầu tiên`)
  let text = raw.replace(picturePattern, '')

  let explanation = ''
  const solution = /\n\s*(?:Lời giải|Hướng dẫn giải|Giải thích)\s*[.:]?/i.exec(text)
  if (solution) {
    explanation = text.slice(solution.index + solution[0].length).trim()
    text = text.slice(0, solution.index)
  }
  let key: string | null = null
  const answer = /\n\s*Đáp (?:án|số)\s*:\s*(.*)/i.exec(text)
  if (answer) {
    key = answer[1]!.trim()
    text = text.slice(0, answer.index) + text.slice(answer.index + answer[0].length)
  }

  const base = { id: crypto.randomUUID(), imageId: null, explanation }
  const build = (): Question => {
    const single = splitOptions(text, 'ABCDEF', '.')
    if (single) {
      const marked = single.correct.indexOf(true)
      const letter = key ? 'ABCDEF'.indexOf(key[0]!.toUpperCase()) : -1
      const index = marked >= 0 ? marked : letter
      if (index < 0) warnings.push(`${label} chưa rõ đáp án đúng`)
      return { ...base, type: 'single', body: single.body, options: single.options, answer: index < 0 ? null : index, points: defaultPoints.single }
    }
    const statements = splitOptions(text, 'abcd', ')')
    if (statements?.options.length === 4) {
      const letters = key?.toUpperCase().match(/Đ|D|S/g)
      const fromKey = letters?.length === 4 ? letters.map((c) => c !== 'S') : null
      if (!fromKey && !statements.correct.includes(true)) warnings.push(`${label} không có ý nào đánh dấu Đúng, hãy kiểm tra lại`)
      return { ...base, type: 'truefalse', body: statements.body, options: statements.options, answer: fromKey ?? statements.correct, points: defaultPoints.truefalse }
    }
    if (key) return { ...base, type: 'short', body: text.trim(), answer: key.split('|').map((a) => a.trim()).filter(Boolean), points: defaultPoints.short }
    warnings.push(`${label} không có phương án hay đáp án nên được nhập thành câu tự luận`)
    return { ...base, type: 'essay', body: text.trim(), points: defaultPoints.essay }
  }
  return { question: build(), picture: pictures[0] ?? null }
}

/** Reads the plain-text exam format also used for Word files. */
export function parseExam(source: string): Parsed {
  const blocks: string[] = []
  for (const line of source.replace(/\r\n?/g, '\n').replaceAll('\u00a0', ' ').split('\n')) {
    if (/^\s*PHẦN\s+[IVX\d]+/i.test(line)) blocks.push('')
    else if (cauPattern.test(line)) blocks.push(`?${line.replace(cauPattern, '')}`)
    else if (blocks.length) blocks[blocks.length - 1] += `\n${line}`
  }
  const warnings: string[] = []
  const parsed = blocks
    .filter((block) => block.startsWith('?'))
    .map((block, i) => parseQuestion(block.slice(1).replace(/\n\s*-*\s*HẾT[\s\S]*$/, ''), `Câu ${i + 1}`, warnings))
  return { questions: parsed.map((p) => p.question), pictures: parsed.map((p) => p.picture), warnings }
}
