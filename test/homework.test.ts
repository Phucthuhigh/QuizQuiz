import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sweepFiles } from '../server/routes/files.ts'
import { fileStore } from '../server/storage.ts'
import { classroom, PDF, PNG, startApp } from './helpers.ts'

const { db, config, signIn } = await startApp()
const soon = () => new Date(Date.now() + 3600_000).toISOString()
const past = new Date(Date.now() - 3600_000).toISOString()
const plain = { title: 'Bài 1 đến 5', body: 'Trang 20', fileIds: [] as string[], dueAt: null as string | null, allowLate: true }

test('a student drafts, hands in, gets it back, redoes it and is marked', async () => {
  const { teacher, student, classId } = await classroom(signIn)
  const sheet = (await teacher.upload('phieu.pdf', PDF)).body.id
  const made = await teacher.post('/homework', { ...plain, fileIds: [sheet], dueAt: soon(), classIds: [classId] })
  assert.equal(made.status, 201, made.raw)
  const url = `/homework/${made.body.ids[0]}`
  const page = (await student.upload('trang1.png', PNG)).body.id
  const save = (fileIds: string[], submit: boolean, note = '') => student.put(`${url}/work`, { fileIds, note, submit })
  const mark = (score: number | null, redo = false) => teacher.put(`${url}/works/${student.id}`, { score, comment: 'Nhận xét', redo })

  assert.equal((await student.get(`/files/${sheet}`)).status, 200)
  assert.equal((await save([], true)).status, 400, 'nothing to hand in')
  assert.equal((await save([page], false)).status, 204)
  assert.equal((await teacher.get(`/files/${page}`)).status, 404, 'a draft is private')
  assert.deepEqual([(await teacher.get(url)).body.works, (await mark(9)).status], [[], 404])

  assert.equal((await save([page], true)).status, 204)
  assert.equal((await save([page], false, 'thêm lời nhắn')).status, 204)
  assert.ok((await student.get(url)).body.work.submittedAt, 'saving again does not take it back')
  const seen = (await teacher.get(url)).body
  assert.deepEqual([seen.works.length, seen.works[0].files[0].id, seen.works[0].late, seen.missing], [1, page, false, []])
  assert.equal((await teacher.get(`/files/${page}`)).status, 200)
  assert.equal((await teacher.get('/homework')).body[0].toGrade, 1)

  assert.equal((await mark(null, true)).status, 204)
  const again = (await student.get('/homework')).body[0]
  assert.deepEqual([again.redo, again.submittedAt, again.comment, again.canEdit], [true, null, 'Nhận xét', true])
  await save([page], true)
  assert.equal((await mark(11)).status, 400)
  assert.equal((await mark(8.5)).status, 204)
  assert.equal((await student.get(url)).body.work.score, 8.5)
  assert.equal((await save([page], true)).status, 400, 'marked work is closed')

  await db.query(`update files set created_at = now() - interval '2 days'`)
  await sweepFiles(db, await fileStore(config))
  for (const id of [sheet, page]) assert.equal((await teacher.get(`/files/${id}`)).status, 200, 'the sweep keeps homework files')
})

test('deadlines: late work is marked late or refused, and forgotten drafts are handed in', async () => {
  const { teacher, student, classId } = await classroom(signIn)
  const make = async (part: object) => `/homework/${(await teacher.post('/homework', { ...plain, ...part, classIds: [classId] })).body.ids[0]}`
  const save = (url: string, submit: boolean) => student.put(`${url}/work`, { fileIds: [], note: 'x = 2', submit })

  const late = await make({ dueAt: past })
  assert.equal((await save(late, true)).status, 204)
  assert.equal((await teacher.get(late)).body.works[0].late, true)
  assert.equal((await save(late, true)).status, 400, 'handed in after the deadline, it stays as it is')

  const strict = await make({ dueAt: past, allowLate: false })
  assert.equal((await save(strict, true)).status, 400)

  const forgotten = await make({ dueAt: soon(), allowLate: false })
  await save(forgotten, false)
  await teacher.put(forgotten, { ...plain, dueAt: past, allowLate: false })
  const [work] = (await teacher.get(forgotten)).body.works
  assert.deepEqual([work.note, work.late], ['x = 2', false])
})

test('homework stays inside its class', async () => {
  const { teacher, student, classId } = await classroom(signIn)
  const [helper, otherTeacher, otherStudent] = [await signIn('teacher'), await signIn('teacher'), await signIn('student')]
  await teacher.post(`/classes/${classId}/teachers`, { email: helper.email })
  const url = `/homework/${(await teacher.post('/homework', { ...plain, classIds: [classId] })).body.ids[0]}`
  const page = (await student.upload('a.png', PNG)).body.id
  await student.put(`${url}/work`, { fileIds: [page], note: '', submit: true })

  const work = { fileIds: [], note: 'x', submit: true }
  const grade = { score: 5, comment: '', redo: false }
  for (const who of [otherTeacher, otherStudent]) {
    assert.equal((await who.get(url)).status, 404)
    assert.equal((await who.get(`/files/${page}`)).status, 404)
    assert.deepEqual((await who.get('/homework')).body, [])
  }
  assert.equal((await otherStudent.put(`${url}/work`, work)).status, 404)
  assert.equal((await otherTeacher.put(`${url}/works/${student.id}`, grade)).status, 404)
  assert.equal((await otherTeacher.post('/homework', { ...plain, classIds: [classId] })).status, 404)
  assert.equal((await student.put(`${url}/works/${student.id}`, grade)).status, 403, 'nobody marks themself')
  assert.equal((await student.post('/homework', { ...plain, classIds: [classId] })).status, 403)
  const stolen = (await teacher.upload('de.pdf', PDF)).body.id
  assert.equal((await student.put(`${url}/work`, { ...work, fileIds: [stolen] })).status, 400, 'only files of your own')

  assert.equal((await helper.put(`${url}/works/${student.id}`, grade)).status, 204)
  assert.equal((await helper.get(`/files/${page}`)).status, 200)
  assert.equal((await helper.put(url, plain)).status, 403)
  assert.equal((await helper.del(url)).status, 403)
  assert.equal((await teacher.del(url)).status, 204)
  assert.deepEqual((await student.get('/homework')).body, [])
})
