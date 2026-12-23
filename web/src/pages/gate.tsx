import { useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router'
import { api } from '../api.ts'
import hero from '../assets/hero.webp'
import { useSession } from '../session.ts'
import { Choices, Field, Logo } from '../ui.tsx'

/** Only paths inside this site, so a crafted link cannot send people elsewhere after sign-in. */
const safePath = (path: string | null) => (path && /^\/(?![/\\])/.test(path) ? path : '/')

export function GatePage({ mode }: { mode: 'login' | 'register' }) {
  const [params] = useSearchParams()
  const client = useQueryClient()
  const session = useSession()
  const [role, setRole] = useState<'student' | 'teacher'>('student')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [busy, setBusy] = useState(false)
  const register = mode === 'register'

  if (session.data) return <Navigate to={safePath(params.get('den'))} replace />

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const { email, password, name } = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    try {
      if (register) {
        const res = await api.post<{ pending: boolean }>('/auth/register', { email, password, name, role })
        if (res.pending) return setPending(true)
      } else await api.post('/auth/login', { email, password })
      await client.resetQueries({ queryKey: ['me'] })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="gate">
      <div className="stack">
        <span className="brand"><Logo size={34} /> QuizQuiz</span>
        <h1>Giao đề, chấm bài, giữ lớp gọn một chỗ.</h1>
        <p className="muted">Đề đúng cấu trúc thi THPT: trắc nghiệm, đúng/sai, trả lời ngắn và tự luận. Học sinh nộp là có điểm.</p>
        <img className="gate-art" src={hero} alt="" />
      </div>
      <div className="card">
        {pending ? (
          <div className="stack" role="status">
            <h2>Đã gửi đăng ký</h2>
            <p>Quản trị viên sẽ duyệt tài khoản giáo viên. Khi được duyệt, bạn đăng nhập bằng email và mật khẩu vừa đặt.</p>
            <Link className="btn" to="/dang-nhap" onClick={() => setPending(false)}>Về trang đăng nhập</Link>
          </div>
        ) : (
          <form className="stack" onSubmit={submit}>
            <h2>{register ? 'Tạo tài khoản' : 'Đăng nhập'}</h2>
            {register && (
              <>
                <Choices label="Bạn là" value={role} onChange={setRole} options={[{ value: 'student', label: 'Học sinh' }, { value: 'teacher', label: 'Giáo viên' }]} />
                <Field label="Họ và tên"><input className="input" name="name" autoComplete="name" required minLength={2} maxLength={80} /></Field>
              </>
            )}
            <Field label="Email"><input className="input" name="email" type="email" autoComplete="username" required /></Field>
            <Field label="Mật khẩu" hint={register ? 'Ít nhất 10 ký tự. Một câu ngắn dễ nhớ là tốt nhất.' : undefined}>
              <input className="input" name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} required minLength={register ? 10 : 1} maxLength={128} />
            </Field>
            {error && <p className="notice bad" role="alert">{error}</p>}
            <button className="btn primary" disabled={busy}>{register ? 'Tạo tài khoản' : 'Đăng nhập'}</button>
            <p className="small muted">
              {register
                ? <>Đã có tài khoản? <Link to={{ pathname: '/dang-nhap', search: params.toString() }}>Đăng nhập</Link></>
                : <>Chưa có tài khoản? <Link to={{ pathname: '/dang-ky', search: params.toString() }}>Tạo tài khoản</Link>. Quên mật khẩu thì nhờ quản trị viên cấp lại.</>}
            </p>
          </form>
        )}
      </div>
    </main>
  )
}
