import { BookOpen, ClipboardCheck, FileText, Home, LogOut, NotebookPen, Settings, ShieldCheck, Users } from 'lucide-react'
import { useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router'
import { api, type Role } from './api.ts'
import { PasswordForm } from './pages/settings.tsx'
import { useSession, useUser } from './session.ts'
import { applyPrefs, defaultPrefs } from './theme.ts'
import { Cut, Load, Logo, toastError } from './ui.tsx'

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

/** Loads the sign-in page afresh, so nothing of this person stays in the tab for the next one. */
export async function signOut() {
  try {
    await api.post('/auth/logout')
    location.assign('/dang-nhap')
  } catch (error) {
    toastError(error)
  }
}

const SIDE_KEY = 'quizquiz.side'
const side = { min: 12, max: 24, normal: 15 }

/** Sidebar width in rem, remembered on this device because screens differ. */
function useSideWidth() {
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(SIDE_KEY))
    return saved >= side.min && saved <= side.max ? saved : side.normal
  })
  const change = (rem: number) => {
    const next = Math.min(side.max, Math.max(side.min, rem))
    setWidth(next)
    localStorage.setItem(SIDE_KEY, String(next))
  }
  const steps: Record<string, number> = { ArrowLeft: width - 1, ArrowRight: width + 1, Home: side.min, End: side.max }
  const handle = {
    role: 'separator',
    tabIndex: 0,
    'aria-orientation': 'vertical',
    'aria-label': 'Độ rộng thanh bên',
    'aria-valuemin': side.min,
    'aria-valuemax': side.max,
    'aria-valuenow': Math.round(width),
    title: 'Kéo để đổi độ rộng, bấm đúp để về mặc định',
    onPointerDown: (e: PointerEvent) => e.currentTarget.setPointerCapture(e.pointerId),
    onPointerMove: (e: PointerEvent) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
      const left = e.currentTarget.parentElement!.getBoundingClientRect().left
      change((e.clientX - left) / parseFloat(getComputedStyle(document.documentElement).fontSize))
    },
    onDoubleClick: () => change(side.normal),
    onKeyDown: (e: KeyboardEvent) => {
      const next = steps[e.key]
      if (next === undefined) return
      e.preventDefault()
      change(next)
    },
  } as const
  return { width, handle }
}

export function Shell() {
  const { width, handle } = useSideWidth()
  const user = useUser()
  const teaches = user.role !== 'student'
  return (
    <div className="app" style={{ '--side': `${width}rem` } as React.CSSProperties}>
      <aside className="side">
        <Link className="brand" to="/"><Logo /> QuizQuiz</Link>
        <nav className="nav" aria-label="Chính">
          <NavLink to="/" end><Home size={19} />Trang chủ</NavLink>
          <NavLink to="/lop"><Users size={19} />Lớp học</NavLink>
          {teaches && <NavLink to="/de"><FileText size={19} />Đề thi</NavLink>}
          <NavLink to="/bai-tap"><NotebookPen size={19} />Bài tập</NavLink>
          <NavLink to="/bai-giao"><ClipboardCheck size={19} />{teaches ? 'Bài giao' : 'Bài thi'}</NavLink>
          <NavLink to="/tai-lieu"><BookOpen size={19} />Tài liệu</NavLink>
          {user.role === 'admin' && <NavLink to="/quan-tri"><ShieldCheck size={19} />Quản trị</NavLink>}
          <NavLink to="/cai-dat"><Settings size={19} />Cài đặt</NavLink>
        </nav>
        <div className="me">
          <span className="avatar" aria-hidden="true">{user.name.split(' ').at(-1)![0]!.toUpperCase()}</span>
          <div className="grow">
            <Cut text={user.name}><b>{user.name}</b></Cut>
            <div className="muted small">{roleNames[user.role]}</div>
          </div>
          <button className="icon-btn" aria-label="Đăng xuất" title="Đăng xuất" onClick={signOut}><LogOut size={18} /></button>
        </div>
      </aside>
      <div className="side-handle" {...handle} />
      <main className="main"><Outlet /></main>
    </div>
  )
}
