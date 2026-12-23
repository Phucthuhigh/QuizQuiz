import { useQuery, useQueryClient } from '@tanstack/react-query'
import { LayoutGrid, Paperclip, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import { api, ApiError, fileUrl, uploadFile, type Answers, type Attempt, type PaperQuestion } from '../api.ts'
import success from '../assets/success.webp'
import { formatClock, formatDateTime, formatNumber } from '../format.ts'
import { letters, sectionsOf, statementLetters } from '../question-types.ts'
import { Rich } from '../rich.tsx'
import { Dialog, Field, Load, Logo, toast, toastError, useAction } from '../ui.tsx'

type Essay = { text: string; files: string[] }
type SetAnswer = (id: string, value: Answers[string]) => void

function isAnswered(q: PaperQuestion, value: Answers[string] | undefined): boolean {
  if (value === undefined || value === null) return false
  if (q.type === 'truefalse') return !(value as (boolean | null)[]).includes(null)
  if (q.type === 'short') return Boolean((value as string).trim())
  if (q.type === 'essay') return Boolean((value as Essay).text.trim() || (value as Essay).files.length)
  return true
}

/** Class of a bubble: filled when chosen, coloured once the key is known. */
function bubbleClass(chosen: boolean, correct: boolean | undefined): string {
  if (correct === undefined) return chosen ? 'on' : ''
  if (correct) return chosen ? 'on good' : 'good'
  return chosen ? 'on bad' : ''
}

function EssayInput({ value, disabled, onChange }: { value: Essay; disabled: boolean; onChange: (value: Essay) => void }) {
  const latest = useRef(value)
  latest.current = value
  const [uploading, setUploading] = useState(false)
  async function attach(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])]
    event.target.value = ''
    setUploading(true)
    try {
      for (const file of files) {
        const { id } = await uploadFile(file)
        onChange({ ...latest.current, files: [...latest.current.files, id].slice(0, 10) })
      }
    } catch (error) {
      toastError(error)
    } finally {
      setUploading(false)
    }
  }
  return (
    <div className="stack tight">
      {disabled ? value.text && <p className="notice pre">{value.text}</p>
        : <textarea className="input" aria-label="Bài làm" value={value.text} maxLength={20000} onChange={(e) => onChange({ ...value, text: e.target.value })} placeholder="Gõ bài làm, hoặc chụp bài trên giấy rồi đính kèm" />}
      <div className="row">
        {value.files.map((id, i) => (
          <span key={id} className="tag">
            <a href={fileUrl(id)} target="_blank" rel="noopener">Tệp {i + 1}</a>
            {!disabled && <button className="icon-btn" style={{ width: '1.5rem', height: '1.5rem' }} aria-label={`Bỏ tệp ${i + 1}`} onClick={() => onChange({ ...value, files: value.files.filter((f) => f !== id) })}><X size={14} /></button>}
          </span>
        ))}
        {!disabled && value.files.length < 10 && (
          <label className="btn small"><Paperclip size={15} />{uploading ? 'Đang tải…' : 'Đính kèm ảnh hoặc PDF'}<input className="sr-only" type="file" multiple disabled={uploading} accept=".png,.jpg,.jpeg,.webp,.pdf,.docx" onChange={attach} /></label>
        )}
        {disabled && !value.text && !value.files.length && <span className="muted">Không có bài làm.</span>}
      </div>
    </div>
  )
}

function QuestionView({ q, number, value, setAnswer }: { q: PaperQuestion; number: number; value: Answers[string] | undefined; setAnswer?: SetAnswer }) {
  const disabled = !setAnswer
  return (
    <>
      <div><b>Câu {number}. </b><Rich text={q.body} /></div>
      {q.imageId && <img className="picture" src={fileUrl(q.imageId)} alt={`Hình của câu ${number}`} />}
      {q.type === 'single' && (
        <div role="group" aria-label={`Phương án câu ${number}`}>
          {(q.order ?? q.options.map((_, i) => i)).map((option, i) => {
            const chosen = value === option
            return (
              <button key={option} className="answer" disabled={disabled} aria-pressed={chosen} onClick={() => setAnswer!(q.id, chosen ? null : option)}>
                <span className={`bubble ${bubbleClass(chosen, q.answer === undefined ? undefined : q.answer === option)}`}>{letters[i]}</span>
                <Rich text={q.options[option]!} />
              </button>
            )
          })}
        </div>
      )}
      {q.type === 'truefalse' && (
        <div className="stack tight">
          {q.options.map((statement, i) => {
            const given = (value as (boolean | null)[] | undefined) ?? [null, null, null, null]
            return (
              <div key={i} className="answer" style={{ cursor: 'default' }}>
                <b>{statementLetters[i]})</b><Rich text={statement} />
                {[true, false].map((side) => (
                  <button key={String(side)} disabled={disabled} aria-pressed={given[i] === side} aria-label={`Câu ${number} ý ${statementLetters[i]}: ${side ? 'Đúng' : 'Sai'}`}
                    className={`bubble ${bubbleClass(given[i] === side, q.answer ? q.answer[i] === side : undefined)}`}
                    onClick={() => setAnswer!(q.id, given.with(i, given[i] === side ? null : side))}>{side ? 'Đ' : 'S'}</button>
                ))}
              </div>
            )
          })}
        </div>
      )}
      {q.type === 'short' && (
        <div className="row">
          <input className="input" style={{ width: '14rem' }} aria-label={`Đáp án câu ${number}`} disabled={disabled} maxLength={50} autoComplete="off" placeholder="Đáp án" value={(value as string | undefined) ?? ''} onChange={(e) => setAnswer!(q.id, e.target.value)} />
          {q.answer && <span className="tag good">Đáp án: {q.answer.join(' hoặc ')}</span>}
        </div>
      )}
      {q.type === 'essay' && <EssayInput value={(value as Essay | undefined) ?? { text: '', files: [] }} disabled={disabled} onChange={(v) => setAnswer!(q.id, v)} />}
    </>
  )
}

/** The answer sheet: every bubble on it can be filled in directly, like the paper one. */
function Sheet({ questions, answers, setAnswer, onJump }: { questions: PaperQuestion[]; answers: Answers; setAnswer?: SetAnswer; onJump?: () => void }) {
  return (
    <div className="stack">
      {sectionsOf(questions).map((s, i) => (
        <section key={i} className="stack tight">
          <h3 className="small">{s.title}</h3>
          <ol>
            {s.items.map(({ question: q, number }) => {
              const value = answers[q.id]
              return (
                <li key={q.id}>
                  <a href={`#q-${q.id}`} onClick={onJump} aria-label={`Tới câu ${number}`}>{number}</a>
                  {q.type === 'single' && (q.order ?? q.options.map((_, n) => n)).map((option, n) => (
                    <button key={option} disabled={!setAnswer} aria-pressed={value === option} aria-label={`Câu ${number} chọn ${letters[n]}`}
                      className={`bubble mini ${bubbleClass(value === option, q.answer === undefined ? undefined : q.answer === option)}`}
                      onClick={() => setAnswer!(q.id, value === option ? null : option)}>{letters[n]}</button>
                  ))}
                  {q.type === 'truefalse' && (
                    <div className="cells">
                      {q.options.flatMap((_, n) => [true, false].map((side) => {
                        const given = (value as (boolean | null)[] | undefined) ?? [null, null, null, null]
                        return (
                          <button key={`${n}${side}`} disabled={!setAnswer} aria-pressed={given[n] === side} aria-label={`Câu ${number} ý ${statementLetters[n]}: ${side ? 'Đúng' : 'Sai'}`}
                            className={`bubble mini ${bubbleClass(given[n] === side, q.answer ? q.answer[n] === side : undefined)}`}
                            onClick={() => setAnswer!(q.id, given.with(n, given[n] === side ? null : side))}>{side ? 'Đ' : 'S'}</button>
                        )
                      }))}
                    </div>
                  )}
                  {q.type === 'short' && <span className="slot number ellipsis">{(value as string | undefined) ?? ''}</span>}
                  {q.type === 'essay' && <span className="slot small">{isAnswered(q, value) ? 'Đã có bài làm' : ''}</span>}
                </li>
              )
            })}
          </ol>
        </section>
      ))}
    </div>
  )
}

function Writing({ attempt }: { attempt: Attempt }) {
  const client = useQueryClient()
  const [answers, setAnswers] = useState(attempt.answers)
  const [status, setStatus] = useState<'saved' | 'saving' | 'offline'>('saved')
  const [left, setLeft] = useState(attempt.remainingMs)
  const [dialog, setDialog] = useState<'submit' | 'sheet'>()
  const [busy, setBusy] = useState(false)
  const latest = useRef(answers)
  const saved = useRef(answers)
  const finished = useRef(false)
  const path = `/attempts/${attempt.id}`

  const reload = useCallback(() => {
    finished.current = true
    return client.invalidateQueries()
  }, [client])

  const setAnswer = useCallback<SetAnswer>((id, value) => {
    latest.current = { ...latest.current, [id]: value }
    setAnswers(latest.current)
  }, [])

  const submit = useCallback(async () => {
    if (finished.current) return
    setBusy(true)
    try {
      await api.post(`${path}/submit`, { answers: latest.current })
      await reload()
    } catch (error) {
      // 409: the server already handed the work in when the time ran out.
      if (error instanceof ApiError && error.status === 409) await reload()
      else toastError(error)
    } finally {
      setBusy(false)
      setDialog(undefined)
    }
  }, [path, reload])

  // Saves shortly after the last change and keeps trying while the network is down.
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function save() {
      const sending = latest.current
      if (sending !== saved.current && !finished.current) {
        setStatus('saving')
        try {
          await api.put(`${path}/answers`, { answers: sending })
          saved.current = sending
          setStatus('saved')
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) await reload()
          else setStatus('offline')
        }
      }
      if (active) timer = setTimeout(save, 2000)
    }
    timer = setTimeout(save, 2000)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [path, reload])

  useEffect(() => {
    if (attempt.remainingMs === null) return
    const end = performance.now() + attempt.remainingMs
    const timer = setInterval(() => {
      const ms = end - performance.now()
      setLeft(ms)
      if (ms > 0) return
      clearInterval(timer)
      toast('Hết giờ, bài đang được nộp')
      void submit()
    }, 500)
    return () => clearInterval(timer)
  }, [attempt.remainingMs, submit])

  useEffect(() => {
    function onHide() {
      if (document.visibilityState !== 'hidden' || finished.current) return
      // keepalive lets both requests finish even if the tab is being closed.
      if (latest.current !== saved.current) api.put(`${path}/answers`, { answers: latest.current }, { keepalive: true }).catch(() => {})
      api.post(`${path}/leave`, {}, { keepalive: true }).catch(() => {})
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [path])

  const answered = attempt.questions.filter((q) => isAnswered(q, answers[q.id])).length
  const missing = attempt.questions.length - answered
  const statusText = { saved: 'Đã lưu', saving: 'Đang lưu…', offline: 'Mất mạng, đang thử lưu lại' }[status]
  return (
    <>
      <header className="paper-head">
        <div className="grow">
          <div className="ellipsis"><b>{attempt.title}</b></div>
          <div className="muted small" role="status">{answered}/{attempt.questions.length} câu · {statusText}</div>
        </div>
        {left !== null && <span className={`clock ${left < 300_000 ? 'low' : ''}`} role="timer" aria-label="Thời gian còn lại">{formatClock(left)}</span>}
        <button className="btn sheet-toggle" aria-label="Mở phiếu tô" onClick={() => setDialog('sheet')}><LayoutGrid size={18} /></button>
        <button className="btn primary" onClick={() => setDialog('submit')}>Nộp bài</button>
      </header>
      <main className="paper">
        <div className="stack loose">
          {sectionsOf(attempt.questions).map((s, i) => (
            <section key={i} className="stack">
              <h2>{s.title}</h2>
              {s.items.map(({ question, number }) => (
                <article key={question.id} id={`q-${question.id}`} className="card stack question">
                  <QuestionView q={question} number={number} value={answers[question.id]} setAnswer={setAnswer} />
                </article>
              ))}
            </section>
          ))}
        </div>
        <aside className="card sheet"><Sheet questions={attempt.questions} answers={answers} setAnswer={setAnswer} /></aside>
      </main>
      {dialog === 'sheet' && <Dialog title="Phiếu tô" onClose={() => setDialog(undefined)}><div className="sheet"><Sheet questions={attempt.questions} answers={answers} setAnswer={setAnswer} onJump={() => setDialog(undefined)} /></div></Dialog>}
      {dialog === 'submit' && (
        <Dialog title="Nộp bài?" onClose={() => setDialog(undefined)}>
          <div className="stack">
            <p>{missing ? `Bạn còn ${missing} câu chưa làm xong.` : 'Bạn đã làm hết các câu.'} Nộp rồi thì không sửa được nữa.</p>
            <div className="row">
              <button className="btn primary" disabled={busy} onClick={submit}>{busy ? 'Đang nộp…' : 'Nộp bài'}</button>
              <button className="btn quiet" onClick={() => setDialog(undefined)}>Làm tiếp</button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  )
}

function MarkForm({ attempt, question }: { attempt: Attempt; question: PaperQuestion }) {
  const { busy, run } = useAction()
  const mark = attempt.marks?.[question.id]
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void run(() => api.put(`/attempts/${attempt.id}/marks`, { questionId: question.id, points: Number(form.get('points')), comment: form.get('comment') }), 'Đã lưu điểm')
  }
  return (
    <form className="stack notice" onSubmit={submit}>
      <Field label={`Điểm (tối đa ${formatNumber(question.points)})`}><input className="input" style={{ width: '8rem' }} name="points" type="number" min={0} max={question.points} step="any" defaultValue={mark?.points} required /></Field>
      <Field label="Nhận xét"><textarea className="input" name="comment" defaultValue={mark?.comment} maxLength={2000} /></Field>
      <div><button className="btn primary small" disabled={busy}>Lưu điểm</button></div>
    </form>
  )
}

function hiddenReason(attempt: Attempt): string {
  if (attempt.reveal === 'answers_after_close') return `Đề và đáp án sẽ mở sau ${formatDateTime(attempt.closesAt!)}.`
  return attempt.reveal === 'score' ? 'Giáo viên chỉ cho xem điểm của bài này.' : 'Giáo viên chưa công bố điểm của bài này.'
}

function Review({ attempt }: { attempt: Attempt }) {
  const [only, setOnly] = useState(false)
  const wrong = (q: PaperQuestion) => (attempt.points?.[q.id] ?? 0) < q.points
  return (
    <>
      <header className="paper-head">
        <Link className="brand" to="/"><Logo /></Link>
        <div className="grow">
          <div className="ellipsis"><b>{attempt.title}</b></div>
          <div className="muted small">{attempt.student} · nộp {formatDateTime(attempt.submittedAt!)}{attempt.leaves !== undefined && ` · rời trang ${attempt.leaves} lần`}</div>
        </div>
        <Link className="btn quiet" to={attempt.canGrade ? `/bai-giao/${attempt.assignmentId}` : '/bai-giao'}>{attempt.canGrade ? 'Về kết quả' : 'Về bài giao'}</Link>
      </header>
      <main className="paper" style={attempt.questions.length ? undefined : { gridTemplateColumns: 'minmax(0, 40rem)', justifyContent: 'center' }}>
        <div className="stack loose">
          <section className="card empty">
            <img src={success} alt="" />
            {attempt.score === undefined ? <h1>Đã nộp bài</h1> : <h1 className="number">{formatNumber(attempt.score)}/{formatNumber(attempt.maxScore!)} điểm</h1>}
            {attempt.needsGrading && <p>Điểm này chưa gồm câu tự luận đang chờ chấm.</p>}
            {!attempt.questions.length && <p>{hiddenReason(attempt)}</p>}
          </section>
          {attempt.questions.length > 0 && <label className="check"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />Chỉ hiện câu chưa đạt điểm tối đa</label>}
          {sectionsOf(attempt.questions).map((s, i) => (
            <section key={i} className="stack">
              <h2>{s.title}</h2>
              {s.items.filter(({ question }) => !only || wrong(question)).map(({ question: q, number }) => {
                const points = attempt.points?.[q.id]
                const comment = attempt.marks?.[q.id]?.comment
                return (
                  <article key={q.id} id={`q-${q.id}`} className="card stack question">
                    <div><span className={`tag number ${points === null ? 'warn' : wrong(q) ? 'bad' : 'good'}`}>{points === null ? 'Chờ chấm' : `${formatNumber(points ?? 0)}/${formatNumber(q.points)} điểm`}</span></div>
                    <QuestionView q={q} number={number} value={attempt.answers[q.id]} />
                    {q.type === 'essay' && attempt.canGrade && <MarkForm attempt={attempt} question={q} />}
                    {comment && !attempt.canGrade && <p className="notice pre"><b>Nhận xét:</b> {comment}</p>}
                    {q.explanation && <div className="notice"><b>Lời giải. </b><Rich text={q.explanation} /></div>}
                  </article>
                )
              })}
            </section>
          ))}
        </div>
        {attempt.questions.length > 0 && <aside className="card sheet"><Sheet questions={attempt.questions} answers={attempt.answers} /></aside>}
      </main>
    </>
  )
}

export function AttemptPage() {
  const { id } = useParams()
  const query = useQuery({ queryKey: ['attempt', id], queryFn: () => api.get<Attempt>(`/attempts/${id}`), staleTime: Infinity, gcTime: 0 })
  return (
    <Load query={query}>
      {(attempt) => {
        if (attempt.submittedAt) return <Review attempt={attempt} />
        if (attempt.canGrade) return <main className="empty"><h1>{attempt.student} đang làm bài</h1><Link className="btn" to={`/bai-giao/${attempt.assignmentId}`}>Về kết quả</Link></main>
        return <Writing key={attempt.id} attempt={attempt} />
      }}
    </Load>
  )
}
