import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, ClipboardPaste, FileUp, ImagePlus, Plus, Save, Send, Trash2, X } from 'lucide-react'
import { memo, useCallback, useEffect, useState, type ChangeEvent } from 'react'
import { useBlocker, useParams } from 'react-router'
import { api, fileUrl, uploadFile, type Exam, type Question, type QuestionType } from '../api.ts'
import { formatNumber } from '../format.ts'
import { readDocx } from '../import/docx.ts'
import { parseExam } from '../import/parse.ts'
import { letters, sectionsOf, statementLetters, typeNames } from '../question-types.ts'
import { Rich } from '../rich.tsx'
import { Confirm, Dialog, Field, Load, toast, toastError, useAction } from '../ui.tsx'
import { AssignDialog } from './assign-dialog.tsx'

function newQuestion(type: QuestionType): Question {
  const base = { id: crypto.randomUUID(), body: '', imageId: null, explanation: '' }
  if (type === 'single') return { ...base, type, options: ['', '', '', ''], answer: null, points: 0.25 }
  if (type === 'truefalse') return { ...base, type, options: ['', '', '', ''], answer: [null, null, null, null], points: 1 }
  if (type === 'short') return { ...base, type, answer: [''], points: 0.5 }
  return { ...base, type, points: 1 }
}

/** Shows the rendered version only when it differs from what was typed. */
function Preview({ text }: { text: string }) {
  return /\$[^$]+\$|\*\*/.test(text) ? <div className="notice"><Rich text={text} /></div> : null
}

type CardProps = { question: Question; number: number; locked: boolean; onChange: (q: Question) => void; onMove: (id: string, by: number) => void; onRemove: (id: string) => void }

const QuestionCard = memo(function QuestionCard({ question: q, number, locked, onChange, onMove, onRemove }: CardProps) {
  const label = `Câu ${number}`
  const setOption = (i: number, text: string) => 'options' in q && onChange({ ...q, options: q.options.with(i, text) })

  async function pickImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      onChange({ ...q, imageId: (await uploadFile(file)).id })
    } catch (error) {
      toastError(error)
    }
  }

  return (
    <article className="card stack question" id={`q-${q.id}`}>
      <div className="row between">
        <h3>{label} <span className="tag">{typeNames[q.type]}</span></h3>
        <div className="row">
          <label className="row small">Điểm <input className="input" style={{ width: '5rem' }} type="number" min={0} max={100} step="any" value={q.points} onChange={(e) => onChange({ ...q, points: Math.max(0, Number(e.target.value)) })} /></label>
          {!locked && (
            <>
              <button className="icon-btn" aria-label={`Đưa ${label} lên`} title="Lên" onClick={() => onMove(q.id, -1)}><ArrowUp size={17} /></button>
              <button className="icon-btn" aria-label={`Đưa ${label} xuống`} title="Xuống" onClick={() => onMove(q.id, 1)}><ArrowDown size={17} /></button>
              <button className="icon-btn" aria-label={`Xoá ${label}`} title="Xoá" onClick={() => onRemove(q.id)}><Trash2 size={17} /></button>
            </>
          )}
        </div>
      </div>
      <Field label="Nội dung"><textarea className="input" value={q.body} maxLength={5000} onChange={(e) => onChange({ ...q, body: e.target.value })} placeholder="Gõ công thức giữa hai dấu $, ví dụ $x^2 + 1$" /></Field>
      <Preview text={q.body} />
      {q.imageId ? (
        <div className="row"><img className="picture" src={fileUrl(q.imageId)} alt={`Hình của ${label}`} /><button className="btn quiet small" onClick={() => onChange({ ...q, imageId: null })}><X size={15} />Bỏ hình</button></div>
      ) : (
        <div><label className="btn quiet small"><ImagePlus size={16} />Thêm hình<input className="sr-only" type="file" accept=".png,.jpg,.jpeg,.webp" onChange={pickImage} /></label></div>
      )}

      {q.type === 'single' && (
        <div className="stack tight">
          <span className="legend">Phương án <span className="muted small">tô vào ô của đáp án đúng</span></span>
          {q.options.map((option, i) => (
            <div key={i} className="stack tight">
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <button className={`bubble ${q.answer === i ? 'on' : ''}`} aria-pressed={q.answer === i} aria-label={`${letters[i]} là đáp án đúng`} onClick={() => onChange({ ...q, answer: i })}>{letters[i]}</button>
                <input className="input" aria-label={`Phương án ${letters[i]}`} value={option} maxLength={1000} onChange={(e) => setOption(i, e.target.value)} />
                {!locked && q.options.length > 2 && (
                  <button className="icon-btn" aria-label={`Bỏ phương án ${letters[i]}`} title="Bỏ" onClick={() => onChange({ ...q, options: q.options.toSpliced(i, 1), answer: q.answer === null || q.answer === i ? null : q.answer - (q.answer > i ? 1 : 0) })}><X size={16} /></button>
                )}
              </div>
              <Preview text={option} />
            </div>
          ))}
          {!locked && q.options.length < 6 && <div><button className="btn quiet small" onClick={() => onChange({ ...q, options: [...q.options, ''] })}><Plus size={15} />Thêm phương án</button></div>}
        </div>
      )}
      {q.type === 'truefalse' && (
        <div className="stack tight">
          <span className="legend">Bốn ý <span className="muted small">tô Đ hoặc S cho từng ý</span></span>
          {q.options.map((option, i) => (
            <div key={i} className="stack tight">
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <b>{statementLetters[i]})</b>
                <input className="input" aria-label={`Ý ${statementLetters[i]}`} value={option} maxLength={1000} onChange={(e) => setOption(i, e.target.value)} />
                {[true, false].map((value) => (
                  <button key={String(value)} className={`bubble ${q.answer[i] === value ? 'on' : ''}`} aria-pressed={q.answer[i] === value} aria-label={`Ý ${statementLetters[i]} ${value ? 'đúng' : 'sai'}`}
                    onClick={() => onChange({ ...q, answer: q.answer.with(i, value) })}>{value ? 'Đ' : 'S'}</button>
                ))}
              </div>
              <Preview text={option} />
            </div>
          ))}
        </div>
      )}
      {q.type === 'short' && (
        <Field label="Đáp án" hint="Nhiều cách viết thì ngăn bằng dấu |. Dấu phẩy và dấu chấm thập phân được coi như nhau.">
          <input className="input" value={q.answer.join('|')} onChange={(e) => onChange({ ...q, answer: e.target.value.split('|').slice(0, 10).map((a) => a.slice(0, 50)) })} placeholder="7,54" />
        </Field>
      )}
      {q.type === 'essay' && <p className="muted small">Học sinh gõ bài hoặc đính kèm ảnh, PDF bài làm. Bạn chấm điểm và nhận xét trong trang kết quả.</p>}
      <details open={Boolean(q.explanation)}>
        <summary className="muted small">Lời giải</summary>
        <div className="stack tight"><textarea className="input" aria-label={`Lời giải ${label}`} value={q.explanation} maxLength={5000} onChange={(e) => onChange({ ...q, explanation: e.target.value })} /><Preview text={q.explanation} /></div>
      </details>
    </article>
  )
})

const sample = `Câu 1. Đạo hàm của hàm số $y = x^2$ là
A. $x$
*B. $2x$
C. $2$
D. $x^2$
Câu 2. Cho hàm số $y = x^3 - 3x$.
*a) Hàm số có hai điểm cực trị.
b) Hàm số đồng biến trên $\\mathbb{R}$.
*c) Đồ thị đi qua gốc toạ độ.
d) Giá trị cực đại bằng $-2$.
Câu 3. Tính $\\sqrt{2}$, làm tròn đến hàng phần trăm.
Đáp án: 1,41
Lời giải: $\\sqrt{2} \\approx 1{,}414$.`

function PasteDialog({ onImport, onClose }: { onImport: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  return (
    <Dialog title="Dán đề dạng văn bản" onClose={onClose}>
      <div className="stack">
        <p className="muted small">Mỗi câu bắt đầu bằng “Câu 1.”. Đặt dấu * trước phương án hoặc ý đúng. Câu trả lời ngắn có dòng “Đáp án:”.</p>
        <textarea className="input" style={{ minHeight: '16rem' }} aria-label="Nội dung đề" value={text} onChange={(e) => setText(e.target.value)} placeholder={sample} />
        <div className="row">
          <button className="btn primary" disabled={!text.trim()} onClick={() => onImport(text)}>Thêm vào đề</button>
          <button className="btn quiet" onClick={() => setText(sample)}>Dùng đề mẫu</button>
        </div>
      </div>
    </Dialog>
  )
}

type Draft = Omit<Exam, 'id' | 'hasAttempts'>

function Editor({ exam }: { exam: Exam }) {
  const { busy, run } = useAction()
  const [draft, setDraft] = useState<Draft>(exam)
  const [dirty, setDirty] = useState(false)
  const [importing, setImporting] = useState(false)
  const [warnings, setWarnings] = useState<string[]>([])
  const [dialog, setDialog] = useState<'paste' | 'assign'>()
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname)
  const locked = exam.hasAttempts

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [dirty])

  const edit = useCallback((change: (d: Draft) => Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...change(d) }))
    setDirty(true)
  }, [])
  const changeQuestion = useCallback((q: Question) => edit((d) => ({ questions: d.questions.map((old) => (old.id === q.id ? q : old)) })), [edit])
  const removeQuestion = useCallback((id: string) => edit((d) => ({ questions: d.questions.filter((q) => q.id !== id) })), [edit])
  const moveQuestion = useCallback((id: string, by: number) => edit((d) => {
    const from = d.questions.findIndex((q) => q.id === id)
    const to = from + by
    if (to < 0 || to >= d.questions.length) return {}
    return { questions: d.questions.with(from, d.questions[to]!).with(to, d.questions[from]!) }
  }), [edit])

  async function save(): Promise<boolean> {
    const { title, subject, grade, description, questions } = draft
    let regraded = 0
    const ok = await run(async () => {
      regraded = (await api.put<{ regraded: number }>(`/exams/${exam.id}`, { title, subject, grade, description, questions })).regraded
    })
    if (!ok) return false
    toast(regraded ? `Đã lưu đề và chấm lại ${regraded} bài` : 'Đã lưu đề')
    setDirty(false)
    return true
  }

  async function importText(text: string, files: File[] = [], extra: string[] = []) {
    const parsed = parseExam(text)
    if (!parsed.questions.length) return toast('Không tìm thấy câu nào. Mỗi câu cần bắt đầu bằng “Câu 1.”, “Câu 2.”…', true)
    setImporting(true)
    try {
      const questions: Question[] = []
      for (const [i, q] of parsed.questions.entries()) {
        const picture = parsed.pictures[i]
        const file = picture === null || picture === undefined ? undefined : files[picture]
        questions.push(file ? { ...q, imageId: (await uploadFile(file)).id } : q)
      }
      edit((d) => ({ questions: [...d.questions, ...questions] }))
      setWarnings([...extra, ...parsed.warnings])
      setDialog(undefined)
      toast(`Đã nhập ${questions.length} câu. Kiểm tra lại rồi bấm Lưu đề.`)
    } catch (error) {
      toastError(error)
    } finally {
      setImporting(false)
    }
  }

  async function pickDocx(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const { text, pictures, warnings } = await readDocx(file)
      await importText(text, pictures, warnings)
    } catch {
      toast('Không đọc được file này. Hãy lưu lại ở định dạng .docx rồi thử lại.', true)
    }
  }

  const sections = sectionsOf(draft.questions)
  const total = draft.questions.reduce((sum, q) => sum + q.points, 0)
  const setPoints = (type: QuestionType, points: number) => edit((d) => ({ questions: d.questions.map((q) => (q.type === type ? { ...q, points } : q)) }))

  return (
    <div className="stack loose">
      <div className="row between">
        <h1>{draft.title || 'Đề chưa đặt tên'}</h1>
        <div className="row">
          <button className="btn primary" disabled={busy || !dirty} onClick={save}><Save size={17} />{dirty ? 'Lưu đề' : 'Đã lưu'}</button>
          <button className="btn" disabled={busy || !draft.questions.length} onClick={async () => { if (!dirty || (await save())) setDialog('assign') }}><Send size={17} />Giao đề</button>
        </div>
      </div>
      {locked && <p className="notice warn">Đã có học sinh làm đề này. Bạn sửa được chữ, điểm và đáp án; bài đã nộp sẽ được chấm lại khi lưu. Muốn thêm hoặc bớt câu thì hãy nhân bản đề.</p>}
      {warnings.length > 0 && (
        <div className="notice warn">
          <div className="row between"><b>Cần xem lại sau khi nhập</b><button className="icon-btn" aria-label="Ẩn" onClick={() => setWarnings([])}><X size={17} /></button></div>
          <ul>{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </div>
      )}
      <div className="with-rail">
        <div className="stack">
          <section className="card stack">
            <Field label="Tên đề"><input className="input" value={draft.title} maxLength={200} onChange={(e) => edit(() => ({ title: e.target.value }))} /></Field>
            <div className="two">
              <Field label="Môn học"><input className="input" value={draft.subject} maxLength={40} onChange={(e) => edit(() => ({ subject: e.target.value }))} /></Field>
              <Field label="Khối"><input className="input" type="number" min={1} max={13} value={draft.grade} onChange={(e) => edit(() => ({ grade: Number(e.target.value) }))} /></Field>
            </div>
            <Field label="Dặn dò trước khi làm bài"><textarea className="input" value={draft.description} maxLength={1000} onChange={(e) => edit(() => ({ description: e.target.value }))} /></Field>
          </section>
          {sections.map((s, i) => (
            <section key={i} className="stack">
              <h2>{s.title}</h2>
              {s.items.map(({ question, number }) => (
                <QuestionCard key={question.id} question={question} number={number} locked={locked} onChange={changeQuestion} onMove={moveQuestion} onRemove={removeQuestion} />
              ))}
            </section>
          ))}
          {!locked && (
            <section className="card stack tight">
              <span className="legend">Thêm câu</span>
              <div className="row">
                {(Object.keys(typeNames) as QuestionType[]).map((type) => (
                  <button key={type} className="btn small" onClick={() => edit((d) => ({ questions: [...d.questions, newQuestion(type)] }))}><Plus size={15} />{typeNames[type]}</button>
                ))}
              </div>
            </section>
          )}
        </div>
        <aside className="stack sheet">
          {!locked && (
            <section className="card stack tight">
              <label className="btn primary"><FileUp size={17} />{importing ? 'Đang nhập…' : 'Nhập từ Word'}<input className="sr-only" type="file" accept=".docx" disabled={importing} onChange={pickDocx} /></label>
              <button className="btn quiet" disabled={importing} onClick={() => setDialog('paste')}><ClipboardPaste size={17} />Dán văn bản</button>
              <p className="muted small">Trong Word, gạch chân chữ cái của phương án hoặc ý đúng.</p>
            </section>
          )}
          <section className="card stack">
            <div className="row between"><h3>{draft.questions.length} câu</h3><span className={`tag ${Math.abs(total - 10) < 0.001 ? 'good' : 'warn'} number`}>{formatNumber(total)} điểm</span></div>
            {sections.map((s, i) => {
              const same = s.items.every((item) => item.question.points === s.items[0]!.question.points)
              return (
                <div key={i} className="stack tight">
                  <div className="row between small">
                    <b>{typeNames[s.type]}</b>
                    <label className="row small">mỗi câu <input className="input" style={{ width: '4.5rem', minHeight: '2rem' }} type="number" min={0} max={100} step="any" value={same ? s.items[0]!.question.points : ''} placeholder="khác" onChange={(e) => setPoints(s.type, Math.max(0, Number(e.target.value)))} /></label>
                  </div>
                  <div className="row">
                    {s.items.map(({ question, number }) => <a key={question.id} className="bubble mini" style={{ textDecoration: 'none' }} href={`#q-${question.id}`}>{number}</a>)}
                  </div>
                </div>
              )
            })}
            {!draft.questions.length && <p className="muted small">Thêm câu đầu tiên, hoặc nhập cả đề từ Word.</p>}
          </section>
        </aside>
      </div>
      {dialog === 'paste' && <PasteDialog onImport={importText} onClose={() => setDialog(undefined)} />}
      {dialog === 'assign' && <AssignDialog exam={{ id: exam.id, title: draft.title }} onClose={() => setDialog(undefined)} />}
      {blocker.state === 'blocked' && (
        <Confirm title="Bỏ những thay đổi chưa lưu?" text="Đề có thay đổi chưa lưu. Rời trang bây giờ sẽ mất các thay đổi đó." action="Bỏ thay đổi" busy={false}
          onClose={() => blocker.reset()} onConfirm={() => blocker.proceed()} />
      )}
    </div>
  )
}

export function ExamEditorPage() {
  const { id } = useParams()
  const query = useQuery({ queryKey: ['exam', id], queryFn: () => api.get<Exam>(`/exams/${id}`), gcTime: 0 })
  return <Load query={query}>{(exam) => <Editor key={exam.id} exam={exam} />}</Load>
}
