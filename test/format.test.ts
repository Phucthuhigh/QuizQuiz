import assert from 'node:assert/strict'
import { test } from 'node:test'
import { monogram } from '../web/src/format.ts'

test('a class tile shows the class code or initials, never a cut-off word', () => {
  const cases = { 'Toán Gia sư PVMP': 'TG', 'Lớp 12A1': '12A1', 'Toán 12 nâng cao': '12', 'đại số': 'ĐS', 'Toán': 'T', 'Ôn thi 2027': '2027' }
  for (const [name, label] of Object.entries(cases)) assert.equal(monogram(name), label, name)
})
