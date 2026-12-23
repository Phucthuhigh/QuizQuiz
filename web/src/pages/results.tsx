import { useQuery } from '@tanstack/react-query'
import { Copy, Download, Pencil, Settings2, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api, type AttemptRow, type ExamResults, type Results, type ResultSet } from '../api.ts'
import emptyExam from '../assets/empty-exam.webp'
import { windowText } from '../assignment-state.ts'
import { downloadCsv, formatDateTime, formatNumber } from '../format.ts'
import { letters, sectionsOf, statementLetters } from '../question-types.ts'
import { Rich } from '../rich.tsx'
import { Confirm, copy, Cut, Empty, Load, useAction } from '../ui.tsx'
import { AssignDialog } from './assign-dialog.tsx'
import { examLink } from './assignments.tsx'

const minutes = (t: AttemptRow) => Math.max(1, Math.round((new Date(t.submittedAt!).getTime() - new Date(t.startedAt).getTime()) / 60_000))

/** Ten equal bands of the score scale; a full score belongs to the last one. */
function ScoreChart({ scores }: { scores: number[] }) {
  const bands = Array<number>(10).fill(0)
  for (const s of scores) bands[Math.min(9, Math.floor(s * 10))]!++
  const top = Math.max(...bands)
  return (
    <figure style={{ margin: 0 }}>
      <div className="chart" role="img" aria-label={`Phân bố điểm: ${bands.map((n, i) => `${i} đến ${i + 1} điểm có ${n} học sinh`).join(', ')}`}>
        {bands.map((n, i) => <div key={i} title={`${i}–${i + 1} điểm: ${n} học sinh`}>{n > 0 && n}<i style={{ height: `${(n / top) * 80}%` }} /></div>)}
      </div>
      <div className="chart-axis" aria-hidden="true">{bands.map((_, i) => <span key={i}>{i}–{i + 1}</span>)}</div>
    </figure>
  )
}

/** Scores as shares of the full mark, so exams with any total compare on one scale. */
const shares = (attempts: AttemptRow[]) => attempts.filter((t) => t.maxScore).map((t) => t.score! / t.maxScore!)
const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length
const linkOnly = 'Giao bằng link'

/** Who picked what: options of a single choice, or right answers per true/false statement. */
function Choices({ question: q, total }: { question: ResultSet['questionList'][number]; total: number }) {
  if (!q.choices) return null
  const single = q.type === 'single'
  const blank = total - q.choices.reduce((a, b) => a + b, 0)
  return (
    <div className="row small number" style={{ gap: '0.4rem', paddingLeft: '2.4rem' }}>
      {q.choices.map((n, i) => (
        <span key={i} className={`tag ${single && i === q.answer ? 'good' : ''}`}>
          {single ? `${letters[i]}${i === q.answer ? ' ✓' : ''}: ${n}` : `${statementLetters[i]}) ${n}/${total} đúng`}
        </span>
      ))}
      {single && blank > 0 && <span className="muted">Bỏ trống: {blank}</span>}
    </div>
  )
}

function ResultsBody({ data }: { data: ResultSet & { title: string } }) {
  const submitted = data.attempts.filter((t) => t.submittedAt)
  const best = new Map<string, AttemptRow>()
  for (const t of submitted) if ((best.get(t.studentId)?.score ?? -1) < t.score!) best.set(t.studentId, t)
  const scores = shares([...best.values()])
  const classNames = [...new Set(submitted.map((t) => t.className))]

  const exportRows = () => downloadCsv(`Kết quả ${data.title}`, [
    ['Họ và tên', 'Email', 'Lớp', 'Điểm', 'Tối đa', 'Bắt đầu', 'Nộp bài', 'Số phút', 'Rời trang'],
    ...submitted.map((t) => [t.name, t.email, t.className ?? linkOnly, t.score!, t.maxScore!, formatDateTime(t.startedAt), formatDateTime(t.submittedAt!), minutes(t), t.leaves]),
  ])

  return (
    <>
      {scores.length > 0 && (
        <div className="two">
          <section className="card stack">
            <h2>Tổng quan</h2>
            <div className="stats">
              <div className="stat"><b>{scores.length}</b><span className="muted small">học sinh đã nộp</span></div>
              <div className="stat"><b>{formatNumber(average(scores) * 10)}</b><span className="muted small">điểm trung bình</span></div>
              <div className="stat"><b>{formatNumber(Math.max(...scores) * 10)}</b><span className="muted small">điểm cao nhất</span></div>
            </div>
            <p className="muted small">Tính theo bài tốt nhất của mỗi học sinh, quy về thang 10.{submitted.some((t) => t.needsGrading) && ' Chưa gồm câu tự luận đang chờ chấm.'}</p>
          </section>
          <section className="card stack"><h2>Phân bố điểm</h2><ScoreChart scores={scores} /></section>
        </div>
      )}
      {classNames.length > 1 && (
        <section className="card stack">
          <h2>So sánh các lớp</h2>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Lớp</th><th className="right">Bài đã nộp</th><th className="right">Điểm trung bình</th><th className="right">Cao nhất</th></tr></thead>
              <tbody>
                {classNames.map((name) => {
                  const own = shares(submitted.filter((t) => t.className === name))
                  if (!own.length) return null
                  return (
                    <tr key={name}>
                      <td><b>{name ?? linkOnly}</b></td>
                      <td className="right number">{own.length}</td>
                      <td className="right number">{formatNumber(average(own) * 10)}</td>
                      <td className="right number">{formatNumber(Math.max(...own) * 10)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <section className="card stack">
        <div className="row between"><h2>Bài làm</h2><button className="btn small" disabled={!submitted.length} onClick={exportRows}><Download size={16} />Xuất kết quả</button></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Học sinh</th><th>Nộp bài</th><th className="right">Số phút</th><th className="right">Rời trang</th><th className="right">Điểm</th><th /></tr></thead>
            <tbody>
              {data.attempts.map((t) => (
                <tr key={t.id}>
                  <td>{t.submittedAt ? <Link to={`/lam-bai/${t.id}`}><b>{t.name}</b></Link> : <b>{t.name}</b>}<div className="muted small">{classNames.length > 1 ? `${t.className ?? linkOnly} · ` : ''}{t.email}</div></td>
                  <td>{t.submittedAt ? formatDateTime(t.submittedAt) : <span className="tag warn">Đang làm</span>}</td>
                  <td className="right number">{t.submittedAt && minutes(t)}</td>
                  <td className="right number">{t.leaves}</td>
                  <td className="right number">{t.needsGrading ? <span className="tag warn">Chờ chấm</span> : t.submittedAt && <b>{formatNumber(t.score!)}/{formatNumber(t.maxScore!)}</b>}</td>
                  <td className="right">{t.submittedAt && <Link className="btn small quiet" to={`/lam-bai/${t.id}`}>{t.needsGrading ? 'Chấm bài' : 'Xem bài'}</Link>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {submitted.length > 0 && (
        <section className="card stack">
          <h2>Từng câu</h2>
          <p className="muted small">Phần trăm điểm cả lớp đạt được. Câu thấp nhất là câu nên chữa trước.</p>
          {sectionsOf(data.questionList).map((s, i) => (
            <div key={i} className="stack tight">
              <h3>{s.title}</h3>
              {s.items.map(({ question: q, number }) => {
                const waiting = submitted.some((t) => t.points[q.id] === null)
                const rate = q.points ? submitted.reduce((sum, t) => sum + (t.points[q.id] ?? 0), 0) / (submitted.length * q.points) : 0
                return (
                  <div key={q.id} className="stack tight">
                    <div className="row" style={{ flexWrap: 'nowrap' }}>
                      <b className="number" style={{ width: '1.6rem' }}>{number}</b>
                      <Cut className="grow small" text={q.body.split('\n')[0]!}><Rich text={q.body.split('\n')[0]!} /></Cut>
                      {waiting ? <span className="tag warn">Chờ chấm</span> : (
                        <>
                          <div className="meter" style={{ width: '7rem', flex: 'none' }}><i style={{ width: `${rate * 100}%` }} /></div>
                          <span className="number small" style={{ width: '2.8rem', textAlign: 'right' }}>{Math.round(rate * 100)}%</span>
                        </>
                      )}
                    </div>
                    <Choices question={q} total={submitted.length} />
                  </div>
                )
              })}
            </div>
          ))}
        </section>
      )}
    </>
  )
}

function ResultsView({ data }: { data: Results }) {
  const navigate = useNavigate()
  const { busy, run } = useAction()
  const [dialog, setDialog] = useState<'settings' | 'delete'>()

  return (
    <div className="stack loose">
      <header className="row between">
        <div>
          <h1>{data.title}</h1>
          <p className="muted">{data.className ?? linkOnly} · {data.durationMin ? `${data.durationMin} phút` : 'Không tính giờ'} · {windowText(data)}</p>
        </div>
        <div className="row">
          <button className="btn" onClick={() => copy(examLink(data.code), 'link làm bài')}><Copy size={16} />Link làm bài</button>
          {data.ownsExam && <Link className="btn quiet" to={`/de/${data.examId}`}><Pencil size={16} />Sửa đề</Link>}
          {data.canEdit && (
            <>
              <button className="icon-btn" aria-label="Cài đặt bài giao" title="Cài đặt" onClick={() => setDialog('settings')}><Settings2 size={19} /></button>
              <button className="icon-btn" aria-label="Xoá bài giao" title="Xoá" onClick={() => setDialog('delete')}><Trash2 size={18} /></button>
            </>
          )}
        </div>
      </header>
      {!data.attempts.length ? (
        <div className="card"><Empty image={emptyExam} title="Chưa có ai làm bài" text="Kết quả sẽ hiện ở đây ngay khi học sinh đầu tiên bắt đầu. Mã đề:"><button className="btn code" onClick={() => copy(data.code, 'mã đề')}>{data.code}</button></Empty></div>
      ) : (
        <>
          <ResultsBody data={data} />
          {data.missing.length > 0 && <section className="card stack tight"><h2>Chưa làm ({data.missing.length})</h2><p>{data.missing.map((m) => m.name).join(', ')}</p></section>}
        </>
      )}
      {dialog === 'settings' && <AssignDialog exam={{ id: data.examId, title: data.title }} assignment={data} onClose={() => setDialog(undefined)} />}
      {dialog === 'delete' && (
        <Confirm title="Xoá bài giao?" text={data.attempts.length ? `${data.attempts.length} bài làm cùng điểm số sẽ bị xoá hẳn, không khôi phục được. Nếu chỉ muốn ngừng nhận bài, hãy đặt giờ đóng đề.` : 'Học sinh sẽ không mở được link này nữa. Đề gốc vẫn còn trong kho.'}
          action="Xoá bài giao" busy={busy} onClose={() => setDialog(undefined)}
          onConfirm={async () => { if (await run(() => api.del(`/assignments/${data.id}`), 'Đã xoá bài giao')) navigate('/bai-giao') }} />
      )}
    </div>
  )
}

export function ResultsPage() {
  const { id } = useParams()
  const query = useQuery({ queryKey: ['results', id], queryFn: () => api.get<Results>(`/assignments/${id}/results`), refetchInterval: 30_000 })
  return <Load query={query}>{(data) => <ResultsView data={data} />}</Load>
}

/** The same exam across every class it was given to. */
export function ExamResultsPage() {
  const { id } = useParams()
  const query = useQuery({ queryKey: ['exam-results', id], queryFn: () => api.get<ExamResults>(`/assignments/by-exam/${id}/results`) })
  return (
    <Load query={query}>
      {(data) => (
        <div className="stack loose">
          <header className="row between">
            <div><h1>{data.title}</h1><p className="muted">Gộp mọi lần giao đề này</p></div>
            <Link className="btn quiet" to={`/bai-giao?de=${data.id}`}>Xem từng lần giao</Link>
          </header>
          {data.attempts.length ? <ResultsBody data={data} /> : <div className="card"><Empty image={emptyExam} title="Chưa có ai làm bài" text="Kết quả sẽ hiện ở đây khi có học sinh nộp bài." /></div>}
        </div>
      )}
    </Load>
  )
}
