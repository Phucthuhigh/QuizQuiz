import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { after, test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { sweepFiles } from '../server/routes/files.ts'
import { fileStore } from '../server/storage.ts'
import { startApp } from './helpers.ts'

/** Stands in for a private bucket: refuses unsigned requests and damaged uploads. */
const objects = new Map<string, Buffer>()
let broken = false
const bucket = createServer(async (req, res) => {
  const body = await buffer(req)
  const key = req.url!.replace('/files/', '')
  const answer = (status: number, content?: Buffer) => res.writeHead(status).end(content)
  if (broken) return answer(403)
  if (!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 Credential=key/')) return answer(403)
  if (req.method === 'GET') return objects.has(key) ? answer(200, objects.get(key)) : answer(404)
  if (req.method === 'DELETE') return objects.delete(key), answer(204)
  if (Number(req.headers['content-length']) !== body.length || req.headers['content-md5'] !== createHash('md5').update(body).digest('base64')) return answer(400)
  objects.set(key, body)
  answer(200)
})
await new Promise<void>((done) => bucket.listen(0, '127.0.0.1', done))
after(() => bucket.close())

const { port } = bucket.address() as { port: number }
const { db, config, signIn } = await startApp({ s3: { url: `http://127.0.0.1:${port}/files`, keyId: 'key', secret: 'secret' } })
const uploads = join(config.dataDir, 'uploads')
const pdf = Buffer.concat([Buffer.from('%PDF-1.7'), Buffer.alloc(200_000, 7)])

test('uploads live in the bucket and are still served through the permission check', async () => {
  const teacher = await signIn('teacher')
  const { status, body } = await teacher.upload('a.pdf', pdf)
  assert.equal(status, 201)
  assert.equal((await teacher.get(`/files/${body.id}`)).raw.length, pdf.length, 'readable at once')
  while (readdirSync(uploads).length) await setTimeout(10)
  assert.deepEqual(objects.get(body.id), pdf)
  const opened = await teacher.get(`/files/${body.id}`)
  assert.deepEqual([opened.status, opened.raw.length, opened.headers['content-type']], [200, pdf.length, 'application/pdf'])
  assert.equal((await (await signIn('teacher')).get(`/files/${body.id}`)).status, 404)

  await db.query(`update files set created_at = now() - interval '2 days' where id = $1`, [body.id])
  await sweepFiles(db, await fileStore(config))
  assert.equal(objects.has(body.id), false, 'an unused file is removed from the bucket')
})

test('files from before the bucket stay readable and then move', async () => {
  const teacher = await signIn('teacher')
  const id = randomUUID()
  await db.query(`insert into files (id, owner_id, name, mime, size) values ($1, $2, 'cu.pdf', 'application/pdf', $3)`, [id, teacher.id, pdf.length])
  writeFileSync(join(uploads, id), pdf)
  assert.equal((await teacher.get(`/files/${id}`)).raw.length, pdf.length)

  broken = true
  await assert.rejects((await fileStore(config)).tidy())
  assert.equal(existsSync(join(uploads, id)), true, 'kept until the bucket has it')
  assert.equal((await teacher.upload('b.pdf', pdf)).status, 201, 'a broken bucket does not stop uploads')
  broken = false

  await (await fileStore(config)).tidy()
  assert.deepEqual([readdirSync(uploads), objects.get(id)?.length], [[], pdf.length])
  assert.equal((await teacher.get(`/files/${id}`)).raw.length, pdf.length)
})

test('a file refused over quota is not kept', async () => {
  const student = await signIn('student')
  await db.query(`insert into files (owner_id, name, mime, size) values ($1, 'x.pdf', 'application/pdf', $2)`, [student.id, 200 * 1024 * 1024])
  const before = objects.size
  assert.equal((await student.upload('c.pdf', pdf)).status, 413)
  assert.deepEqual([objects.size, readdirSync(uploads)], [before, []])
})
