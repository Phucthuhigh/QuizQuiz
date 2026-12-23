import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router'
import { api, type Intro } from '../api.ts'
import { canStart, windowState, windowText } from '../assignment-state.ts'
import { formatNumber } from '../format.ts'
import { useUser } from '../session.ts'
import { Load, useAction } from '../ui.tsx'
import { revealOptions } from './assign-dialog.tsx'

export function IntroPage() {
  const { code } = useParams()
  const student = useUser().role === 'student'
  const navigate = useNavigate()
  const { busy, run } = useAction()
  const query = useQuery({ queryKey: ['intro', code], queryFn: () => api.get<Intro>(`/assignments/by-code/${encodeURIComponent(code!)}`) })

  async function start(assignmentId: string) {
    let id = ''
    if (await run(async () => { id = (await api.post<{ id: string }>('/attempts', { assignmentId })).id })) navigate(`/lam-bai/${id}`)
  }

  return (
    <Load query={query}>
      {(a) => {
        const state = windowState(a)
        const left = a.maxAttempts ? a.maxAttempts - a.attemptsUsed : null
        return (
          <div className="card stack loose" style={{ maxWidth: '44rem', margin: '0 auto', padding: '2rem' }}>
            <div className="stack tight">
              <span className="muted">{a.className ?? 'Đề giao bằng link'} · {a.subject}</span>
              <h1>{a.title}</h1>
              {a.description && <p className="pre">{a.description}</p>}
            </div>
            <div className="stats">
              <div className="stat"><b>{a.questions}</b><span className="muted">câu hỏi</span></div>
              <div className="stat"><b>{a.durationMin ?? '∞'}</b><span className="muted">{a.durationMin ? 'phút' : 'không tính giờ'}</span></div>
              <div className="stat"><b>{left ?? '∞'}</b><span className="muted">lượt làm còn lại</span></div>
            </div>
            <ul className="stack tight">
              <li>{windowText(a)}.</li>
              <li>Sau khi nộp: {revealOptions.find((o) => o.value === a.reveal)!.label.toLowerCase()}.</li>
              <li>Bài được lưu liên tục. Mất mạng hay tắt máy thì mở lại đề và làm tiếp, đồng hồ vẫn chạy.</li>
              <li>Giáo viên thấy số lần bạn rời khỏi trang làm bài.</li>
            </ul>
            {a.bestScore !== null && <p className="notice">Điểm cao nhất của bạn: <b>{formatNumber(a.bestScore)}/{formatNumber(a.maxScore)}</b></p>}
            <div className="row">
              {!student ? <p className="muted">Đây là trang học sinh thấy trước khi làm bài. Chỉ tài khoản học sinh mới bắt đầu được.</p>
                : a.openAttemptId ? <button className="btn primary" disabled={busy} onClick={() => start(a.id)}>Làm tiếp</button>
                : canStart(a) ? <button className="btn primary" disabled={busy} onClick={() => start(a.id)}>{a.attemptsUsed ? 'Làm lại' : 'Bắt đầu làm bài'}</button>
                : <p className="muted">{state === 'early' ? 'Đề chưa mở.' : state === 'closed' ? 'Đề đã đóng.' : 'Bạn đã dùng hết lượt làm.'}</p>}
              {a.lastAttemptId && <Link className="btn quiet" to={`/lam-bai/${a.lastAttemptId}`}>Xem bài gần nhất</Link>}
            </div>
          </div>
        )
      }}
    </Load>
  )
}
