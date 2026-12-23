import { useQueryClient } from '@tanstack/react-query'
import { BookOpen, ClipboardCheck, FileText, Home, LogOut, Settings, ShieldCheck, Users } from 'lucide-react'
import { useEffect } from 'react'
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router'
import { api, type Role } from './api.ts'
import { PasswordForm } from './pages/settings.tsx'
import { useSession, useUser } from './session.ts'
import { applyPrefs, defaultPrefs } from './theme.ts'
import { Load, Logo, toastError } from './ui.tsx'

export const roleNames: Record<Role, string> = { admin: 'Quản trị viên', teacher: 'Giáo viên', student: 'Học sinh' }

export function SignedIn() {
  const session = useSession()
  const { pathname } = useLocation()
  const prefs = session.data?.prefs
  useEffect(() => {
    if (prefs) applyPrefs({ ...defaultPrefs, ...prefs })
  }, [prefs])

  if (session.data === null) return <Navigate to={`/dang-nhap?den=${encodeURIComponent(pathname)}`} replace />
  return (
    <Load query={session}>
      {(user) =>
        user!.mustChangePassword ? (
          <main className="gate">
            <div>
              <h1>Đặt mật khẩu của riêng bạn</h1>
              <p className="muted">Bạn đang dùng mật khẩu tạm. Đổi xong là vào được ngay.</p>
            </div>
            <div className="card"><PasswordForm /></div>
          </main>
        ) : (
          <Outlet />
        )
      }
    </Load>
  )
}

export function useSignOut() {
  const client = useQueryClient()
  return async () => {
    try {
      await api.post('/auth/logout')
      client.clear()
      client.setQueryData(['me'], null)
    } catch (error) {
      toastError(error)
    }
  }
}

export function Shell() {
  const user = useUser()
  const signOut = useSignOut()
  const teaches = user.role !== 'student'
  return (
    <div className="app">
      <aside className="side">
        <Link className="brand" to="/"><Logo /> QuizQuiz</Link>
        <nav className="nav" aria-label="Chính">
          <NavLink to="/" end><Home size={19} />Trang chủ</NavLink>
          <NavLink to="/lop"><Users size={19} />Lớp học</NavLink>
          {teaches && <NavLink to="/de"><FileText size={19} />Đề thi</NavLink>}
          <NavLink to="/bai-giao"><ClipboardCheck size={19} />Bài giao</NavLink>
          <NavLink to="/tai-lieu"><BookOpen size={19} />Tài liệu</NavLink>
          {user.role === 'admin' && <NavLink to="/quan-tri"><ShieldCheck size={19} />Quản trị</NavLink>}
          <NavLink to="/cai-dat"><Settings size={19} />Cài đặt</NavLink>
        </nav>
        <div className="me">
          <span className="avatar" aria-hidden="true">{user.name.split(' ').at(-1)![0]!.toUpperCase()}</span>
          <div className="grow">
            <div className="ellipsis"><b>{user.name}</b></div>
            <div className="muted small">{roleNames[user.role]}</div>
          </div>
          <button className="icon-btn" aria-label="Đăng xuất" title="Đăng xuất" onClick={signOut}><LogOut size={18} /></button>
        </div>
      </aside>
      <main className="main"><Outlet /></main>
    </div>
  )
}
