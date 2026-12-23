// Usage: npm run admin -- <email> "<name>"
// Stop the server first when using the embedded database: only one process may open it.
import { join } from 'node:path'
import { loadConfig } from '../config.ts'
import { openDb } from '../db.ts'
import { emailField, nameField } from '../routes/auth.ts'
import { hashPassword, newCode } from '../security.ts'

const email = emailField.parse(process.argv[2])
const name = nameField.parse(process.argv[3])
const config = loadConfig()
const db = await openDb({ url: config.databaseUrl, dir: join(config.dataDir, 'db') })
const password = `${newCode(5)}-${newCode(5)}-${newCode(5)}`
const [user] = await db.query(
  `insert into users (email, name, role, password_hash, must_change_password) values ($1, $2, 'admin', $3, true)
   on conflict (email) do nothing returning id`,
  [email, name, await hashPassword(password)],
)
await db.close()
if (!user) {
  console.error(`${email} đã có tài khoản.`)
  process.exit(1)
}
console.log(`Đã tạo quản trị viên ${email}\nMật khẩu tạm (chỉ hiện một lần): ${password}`)
