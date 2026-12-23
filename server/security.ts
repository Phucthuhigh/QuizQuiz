import { argon2, createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(argon2)

// OWASP's recommended Argon2id minimum. Stored with each hash so it can be raised later.
const params = { memory: 19456, passes: 2, parallelism: 1 }

export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(16)
  const key = await derive('argon2id', { message: password, nonce, tagLength: 32, ...params })
  return [params.memory, params.passes, params.parallelism, nonce.toString('base64'), key.toString('base64')].join('$')
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [memory, passes, parallelism, nonce, key] = stored.split('$')
  const expected = Buffer.from(key!, 'base64')
  const actual = await derive('argon2id', {
    message: password,
    nonce: Buffer.from(nonce!, 'base64'),
    tagLength: expected.length,
    memory: Number(memory),
    passes: Number(passes),
    parallelism: Number(parallelism),
  })
  return timingSafeEqual(actual, expected)
}

const common = ['password', 'matkhau', 'qwerty', '123456', '0123456', 'abc123', 'iloveyou', 'anhyeuem', 'admin']

/** Returns a reason the password is too weak, or null. */
export function passwordProblem(password: string, email: string): string | null {
  const plain = password.toLowerCase()
  if (password.length < 10) return 'Mật khẩu cần ít nhất 10 ký tự'
  if (new Set(plain).size < 5) return 'Mật khẩu lặp lại quá ít ký tự, hãy thêm ký tự khác nhau'
  if (plain.includes(email.split('@')[0]!.toLowerCase())) return 'Mật khẩu không được chứa tên email của bạn'
  // A common word plus a few characters is still among the first guesses.
  if (common.some((word) => plain.includes(word) && plain.length - word.length < 6)) {
    return 'Mật khẩu này quá phổ biến, hãy chọn cụm từ khác'
  }
  return null
}

export const newToken = () => randomBytes(32).toString('base64url')

/** Session tokens are random, so a fast hash is enough to make a leaked table useless. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

/** Codes people type by hand: no 0/O, 1/I/L. */
export function newCode(length = 8): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  return Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join('')
}
