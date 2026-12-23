import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanAnswers, examProblem, gradeAttempt, gradeQuestion, makeLayout } from '../server/questions.ts'
import { sampleQuestions } from './helpers.ts'

const [single, trueFalse, short] = sampleQuestions() as [any, any, any]

test('single choice gives all or nothing', () => {
  assert.equal(gradeQuestion(single, 1), 3)
  assert.equal(gradeQuestion(single, 0), 0)
  assert.equal(gradeQuestion(single, null), 0)
  assert.equal(gradeQuestion(single, undefined), 0)
})

test('true/false follows the 10–25–50–100% rule', () => {
  const key = [true, false, true, false]
  const expected = [0, 0.4, 1, 2, 4]
  for (let right = 0; right <= 4; right++) {
    const answer = key.map((k, i) => (i < right ? k : !k))
    assert.equal(gradeQuestion(trueFalse, answer), expected[right])
  }
  assert.equal(gradeQuestion(trueFalse, [null, null, null, null]), 0)
  assert.equal(gradeQuestion(trueFalse, [true, null, null, null]), 0.4)
})

test('short answers accept equal numbers however they are typed', () => {
  for (const good of ['7,54', '7.54', ' 7, 54 ', '7.540', '+7,54']) assert.equal(gradeQuestion(short, good), 3, good)
  for (const bad of ['', '7', '754', '-7,54', '7,5', '0x7']) assert.equal(gradeQuestion(short, bad), 0, bad)
  assert.equal(gradeQuestion({ ...short, answer: ['-3'] }, '−3'), 3)
  assert.equal(gradeQuestion({ ...short, answer: [''] }, ''), 0)
})

test('essays wait for the teacher, and marks never exceed the maximum', () => {
  const essay = { ...single, type: 'essay', points: 2 }
  const answers = { [essay.id]: { text: 'bài làm', files: [] } }
  assert.equal(gradeAttempt([essay], answers, {}).needsGrading, true)
  assert.equal(gradeAttempt([essay], {}, {}).needsGrading, false)
  const marked = gradeAttempt([essay], answers, { [essay.id]: { points: 5, comment: '' } })
  assert.deepEqual([marked.score, marked.needsGrading], [2, false])
})

test('answers of the wrong shape or for unknown questions are dropped', () => {
  const clean = cleanAnswers([single, trueFalse], { [single.id]: '1', [trueFalse.id]: [true, null, false, null], other: 1, __proto__: { x: 1 } })
  assert.deepEqual(clean, { [trueFalse.id]: [true, null, false, null] })
})

test('shuffling keeps every question and leaves the parts in place', () => {
  const questions = [...sampleQuestions().slice(0, 1), ...sampleQuestions().slice(0, 1), trueFalse, short]
  const layout = makeLayout(questions, true)
  assert.deepEqual(new Set(layout.map((l) => l.id)), new Set(questions.map((q) => q.id)))
  assert.deepEqual(layout.slice(2).map((l) => l.id), [trueFalse.id, short.id])
  assert.deepEqual(layout[0]!.options!.toSorted(), [0, 1, 2, 3])
})

test('incomplete exams are reported', () => {
  assert.equal(examProblem([]), 'Đề chưa có câu hỏi nào')
  assert.equal(examProblem([single, trueFalse, short]), null)
  assert.match(examProblem([single, { ...single, answer: null }])!, /Câu 2/)
  assert.match(examProblem([{ ...trueFalse, answer: [true, null, true, true] }])!, /4 ý/)
  assert.match(examProblem([{ ...short, answer: [' '] }])!, /đáp án/)
})
