import { useQuery } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router'
import { api, type ClassInfo, type StudentAssignment, type StudentHomework, type TeacherAssignment, type TeacherHomework } from '../api.ts'
import emptyClass from '../assets/empty-class.webp'
import hero from '../assets/hero.webp'
import { isWaiting, windowState } from '../assignment-state.ts'
import { formatDateTime } from '../format.ts'
import { useUser } from '../session.ts'
import { Empty, Load } from '../ui.tsx'
import { StudentRows, TeacherRows } from './assignments.tsx'
import { ClassTile, JoinForm } from './classes.tsx'
import { byDue, isDue, StudentHomeworkRows, TeacherHomeworkRows } from './homework.tsx'

const weekday = new Intl.DateTimeFormat('vi-VN', { weekday: 'narrow' })

function WeekStrip({ dates }: { dates: string[] }) {
  const due = new Set(dates.map((d) => new Date(d).toDateString()))
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = new Date()
    day.setDate(day.getDate() + i)
    return day
  })
  return (
    <div className="week">
      {days.map((d, i) => {
        const has = due.has(d.toDateString())
        return (
          <div key={i} className={i === 0 ? 'today' : ''}>
            {weekday.format(d)}<b>{d.getDate()}</b><i className={has ? 'due' : ''} />
            {has && <span className="sr-only">có hạn nộp</span>}
          </div>
        )
      })}
    </div>
  )
}

type Due = { id: string; title: string; className: string | null; dueAt: string | null; to: string }
/** Exams and homework in one list, soonest deadline first. */
const dueList = (exams: (StudentAssignment | TeacherAssignment)[], homework: (StudentHomework | TeacherHomework)[]): Due[] => [
  ...homework.map((h) => ({ ...h, to: `/bai-tap/${h.id}` })),
  ...exams.map((a) => ({ ...a, dueAt: a.closesAt, to: `/thi/${a.code}` })),
].sort(byDue)

function Rail({ items }: { items: Due[] }) {
  const upcoming = items.filter((a) => a.dueAt && new Date(a.dueAt).getTime() > Date.now())
  return (
    <aside className="card stack">
      <h2>7 ngày tới</h2>
      <WeekStrip dates={upcoming.map((a) => a.dueAt!)} />
      {upcoming.length ? (
        <ul className="stack">
          {upcoming.slice(0, 5).map((a) => (
            <li key={a.id}>
              <b>{a.title}</b>
              <div className="muted small">{a.className ?? 'Giao bằng link'} · hạn {formatDateTime(a.dueAt!)}</div>
            </li>
          ))}
        </ul>
      ) : <p className="muted small">Không có bài nào sắp đến hạn.</p>}
    </aside>
  )
}

function ClassGrid() {
  const user = useUser()
  const classes = useQuery({ queryKey: ['classes'], queryFn: () => api.get<ClassInfo[]>('/classes') })
  return (
    <section className="stack">
      <div className="row between"><h2>Lớp học</h2><Link to="/lop">Xem tất cả</Link></div>
      <Load query={classes}>
        {(all) => {
          const active = all.filter((c) => !c.archived)
          if (active.length) return <div className="grid">{active.slice(0, 6).map((c) => <ClassTile key={c.id} info={c} />)}</div>
          return (
            <div className="card">
              {user.role === 'student'
                ? <Empty image={emptyClass} title="Bạn chưa vào lớp nào" text="Nhập mã lớp mà giáo viên gửi cho bạn."><JoinForm /></Empty>
                : <Empty image={emptyClass} title="Chưa có lớp nào" text="Tạo lớp rồi gửi mã lớp cho học sinh."><Link className="btn primary" to="/lop">Tạo lớp đầu tiên</Link></Empty>}
            </div>
          )
        }}
      </Load>
    </section>
  )
}

function StudentDashboard() {
  const user = useUser()
  const query = useQuery({ queryKey: ['assignments'], queryFn: () => api.get<StudentAssignment[]>('/assignments') })
  const homework = useQuery({ queryKey: ['homework', 'all'], queryFn: () => api.get<StudentHomework[]>('/homework') })
  const waiting = query.data?.filter(isWaiting) ?? []
  const toHandIn = homework.data?.filter(isDue).sort(byDue) ?? []
  const all = dueList(waiting, toHandIn)
  return (
    <div className="with-rail">
      <div className="stack loose">
        <section className="banner">
          <div>
            <h1>Chào {user.name.split(' ').at(-1)}</h1>
            <p>{!query.data || !homework.data ? 'Đang xem bài của bạn…' : all.length ? `Bạn có ${all.length} bài chưa nộp.` : 'Bạn đã nộp hết bài. Nghỉ một chút nhé.'}</p>
            {all[0] && <Link className="btn" to={all[0].to}>Mở bài gần nhất<ArrowRight size={17} /></Link>}
          </div>
          <img src={hero} alt="" />
        </section>
        {toHandIn.length > 0 && <section className="card"><h2>Bài tập cần nộp</h2><StudentHomeworkRows items={toHandIn} /></section>}
        {waiting.length > 0 && <section className="card"><h2>Bài thi cần làm</h2><StudentRows items={waiting} /></section>}
        <ClassGrid />
      </div>
      <Rail items={all} />
    </div>
  )
}

function TeacherDashboard() {
  const user = useUser()
  const query = useQuery({ queryKey: ['assignments'], queryFn: () => api.get<TeacherAssignment[]>('/assignments') })
  const homework = useQuery({ queryKey: ['homework', 'all'], queryFn: () => api.get<TeacherHomework[]>('/homework') })
  const items = query.data ?? []
  const unmarked = homework.data?.filter((h) => h.toGrade > 0) ?? []
  const toGrade = items.reduce((sum, a) => sum + a.toGrade, 0)
  const open = items.filter((a) => windowState(a) === 'open').length
  const homeworkToGrade = unmarked.reduce((sum, h) => sum + h.toGrade, 0)
  const [next, action] = toGrade ? [`/bai-giao/${items.find((a) => a.toGrade)!.id}`, 'Chấm bài']
    : homeworkToGrade ? [`/bai-tap/${unmarked[0]!.id}`, 'Chấm bài tập'] : ['/de', 'Mở kho đề']
  return (
    <div className="with-rail">
      <div className="stack loose">
        <section className="banner">
          <div>
            <h1>Chào {user.name.split(' ').at(-1)}</h1>
            <p>
              {!query.data ? 'Đang xem lớp của bạn…'
                : toGrade ? `Có ${toGrade} bài tự luận đang chờ chấm.`
                : homeworkToGrade ? `Có ${homeworkToGrade} bài tập về nhà đang chờ chấm.`
                : open ? `${open} bài đang mở. Không còn bài nào chờ chấm.`
                : 'Chưa có bài nào đang mở. Soạn đề hoặc nhập từ Word để bắt đầu.'}
            </p>
            <Link className="btn" to={next!}>{action}<ArrowRight size={17} /></Link>
          </div>
          <img src={hero} alt="" />
        </section>
        {unmarked.length > 0 && <section className="card"><h2>Bài tập chờ chấm</h2><TeacherHomeworkRows items={unmarked} /></section>}
        <ClassGrid />
        {items.length > 0 && (
          <section className="card">
            <div className="row between"><h2>Bài giao gần đây</h2><Link to="/bai-giao">Xem tất cả</Link></div>
            <TeacherRows items={items.slice(0, 5)} />
          </section>
        )}
      </div>
      <Rail items={dueList(items, homework.data ?? [])} />
    </div>
  )
}

export function DashboardPage() {
  return useUser().role === 'student' ? <StudentDashboard /> : <TeacherDashboard />
}
