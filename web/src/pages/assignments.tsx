import { useQuery } from '@tanstack/react-query'
import { ChartColumn, Copy, Search } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api, type StudentAssignment, type TeacherAssignment } from '../api.ts'
import emptyExam from '../assets/empty-exam.webp'
import { isWaiting, windowState, windowText } from '../assignment-state.ts'
import { formatNumber } from '../format.ts'
import { useUser } from '../session.ts'
import { copy, Empty, Load } from '../ui.tsx'

export const examLink = (code: string) => `${location.origin}/thi/${code}`

const windowTags = { early: 'warn', open: 'good', closed: '' }
const windowNames = { early: 'Chưa mở', open: 'Đang mở', closed: 'Đã đóng' }

export function StudentRows({ items }: { items: StudentAssignment[] }) {
  return (
    <ul className="list">
      {items.map((a) => (
        <li key={a.id}>
          <div className="grow">
            <Link className="title" to={`/thi/${a.code}`}>{a.title}</Link>
            <div className="muted small">{a.className ?? 'Giao bằng link'} · {a.questions} câu · {a.durationMin ? `${a.durationMin} phút` : 'Không tính giờ'} · {windowText(a)}</div>
          </div>
          {a.openAttemptId ? <span className="tag warn">Đang làm dở</span>
            : a.bestScore !== null ? <span className="tag accent number">{formatNumber(a.bestScore)}/{formatNumber(a.maxScore)}</span>
            : a.attemptsUsed ? <span className="tag good">Đã nộp</span>
            : <span className={`tag ${windowTags[windowState(a)]}`}>{windowNames[windowState(a)]}</span>}
        </li>
      ))}
    </ul>
  )
}

export function TeacherRows({ items }: { items: TeacherAssignment[] }) {
  return (
    <ul className="list">
      {items.map((a) => (
        <li key={a.id}>
          <div className="grow">
            <Link className="title" to={`/bai-giao/${a.id}`}>{a.title}</Link>
            <div className="muted small">{a.className ?? 'Giao bằng link'} · {windowText(a)}</div>
          </div>
          {a.toGrade > 0 && <span className="tag warn">{a.toGrade} chờ chấm</span>}
          <span className="tag number">{a.classId ? `${a.submitted}/${a.students}` : a.submitted} đã nộp</span>
          <span className={`tag ${windowTags[windowState(a)]}`}>{windowNames[windowState(a)]}</span>
          <Link className="btn small" to={`/bai-giao/${a.id}`}><ChartColumn size={15} />Kết quả</Link>
          <button className="icon-btn" aria-label="Sao chép link làm bài" title="Sao chép link làm bài" onClick={() => copy(examLink(a.code), 'link làm bài')}><Copy size={17} /></button>
        </li>
      ))}
    </ul>
  )
}

function CodeForm() {
  const navigate = useNavigate()
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    navigate(`/thi/${encodeURIComponent(String(new FormData(event.currentTarget).get('code')).trim())}`)
  }
  return (
    <form className="row" onSubmit={submit}>
      <input className="input code" style={{ width: '12rem' }} name="code" aria-label="Mã đề" placeholder="MÃ ĐỀ" required maxLength={20} autoComplete="off" />
      <button className="btn">Mở đề</button>
    </form>
  )
}

export function AssignmentsPage() {
  const student = useUser().role === 'student'
  const query = useQuery({ queryKey: ['assignments'], queryFn: () => api.get<(StudentAssignment & TeacherAssignment)[]>('/assignments') })
  const [search, setSearch] = useState('')
  const examId = useSearchParams()[0].get('de')
  return (
    <div className="stack loose">
      <div className="row between">
        <h1>{student ? 'Bài thi' : 'Bài giao'}</h1>
        {student ? <CodeForm /> : <Link className="btn primary" to="/de">Chọn đề để giao</Link>}
      </div>
      <Load query={query}>
        {(every) => {
          const all = examId ? every.filter((a) => a.examId === examId) : every
          if (!all.length) return <div className="card"><Empty image={emptyExam} title="Chưa có bài nào" text={student ? 'Bài giáo viên giao sẽ hiện ở đây. Có mã đề thì nhập ở ô phía trên.' : 'Chọn một đề trong kho rồi giao cho lớp hoặc lấy link gửi học sinh.'} /></div>
          const items = all.filter((a) => `${a.title} ${a.className ?? ''}`.toLowerCase().includes(search.toLowerCase()))
          return (
            <>
              {examId && <div className="notice row between"><span>Các lần giao đề <b>{all[0]!.title}</b></span><span className="row">{all.length > 1 && <Link className="btn small" to={`/de/${examId}/ket-qua`}><ChartColumn size={15} />Thống kê gộp</Link>}<Link to="/bai-giao">Xem mọi bài giao</Link></span></div>}
              <div className="search"><Search size={17} /><input className="input" type="search" aria-label="Tìm bài giao" placeholder="Tìm theo tên đề hoặc lớp" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
              {student ? (
                <>
                  {items.some(isWaiting) && <section className="card"><h2>Cần làm</h2><StudentRows items={items.filter(isWaiting)} /></section>}
                  {items.some((a) => !isWaiting(a)) && <section className="card"><h2>Đã xong hoặc đã đóng</h2><StudentRows items={items.filter((a) => !isWaiting(a))} /></section>}
                </>
              ) : <div className="card"><TeacherRows items={items} /></div>}
              {!items.length && <p className="muted">Không có bài nào khớp “{search}”.</p>}
            </>
          )
        }}
      </Load>
    </div>
  )
}
