import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseExam } from '../web/src/import/parse.ts'

const exam = `ĐỀ KIỂM TRA
PHẦN I. Trắc nghiệm
Câu 1. Cho tam giác A. Tính $x$
A. 1\t*B. $2$\tC. 3\tD. 4
Câu 2: Chọn
A. một
B. hai
C. ba
D. bốn
Đáp án: C
Lời giải: vì thế.
PHẦN II. Đúng sai
Câu 1. Xét hàm số [[hình 0]]
*a) ý một
b) ý hai
*c) ý ba
d) ý bốn
Câu 2. Khác
a) 1
b) 2
c) 3
d) 4
Đáp án: Đ S S Đ
PHẦN III. Trả lời ngắn
Câu 1. Tính
Đáp án: 7,54|7.54
Câu 2. Chứng minh rằng
------ HẾT ------
Cán bộ coi thi không giải thích gì thêm`

test('reads all four question types with their keys', () => {
  const { questions, pictures, warnings } = parseExam(exam)
  assert.deepEqual(questions.map((q) => q.type), ['single', 'single', 'truefalse', 'truefalse', 'short', 'essay'])
  const [a, b, c, d, e, f] = questions as any[]
  assert.deepEqual([a.body, a.options, a.answer], ['Cho tam giác A. Tính $x$', ['1', '$2$', '3', '4'], 1])
  assert.deepEqual([b.answer, b.explanation, b.options[3]], [2, 'vì thế.', 'bốn'])
  assert.deepEqual([c.body, c.answer], ['Xét hàm số', [true, false, true, false]])
  assert.deepEqual(d.answer, [true, false, false, true])
  assert.deepEqual(e.answer, ['7,54', '7.54'])
  assert.equal(f.body, 'Chứng minh rằng')
  assert.deepEqual(pictures, [null, null, 0, null, null, null])
  assert.equal(warnings.length, 1)
})

test('text without questions gives an empty exam', () => {
  assert.deepEqual(parseExam('xin chào').questions, [])
})
