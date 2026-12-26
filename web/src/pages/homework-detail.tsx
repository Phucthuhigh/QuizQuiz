import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Camera, FileText, ImagePlus, Pencil, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { api, fileUrl, type FileInfo, type Homework, type HomeworkDetails, type HomeworkOfTeacher, type HomeworkWork } from '../api.ts'
import success from '../assets/success.webp'
import { formatDateTime, formatNumber } from '../format.ts'
import { uploadPicture } from '../pictures.ts'
import { Rich } from '../rich.tsx'
import { useUser } from '../session.ts'
import { Confirm, Field, Load, toast, useAction } from '../ui.tsx'
import { dueText, FileList, HomeworkForm } from './homework.tsx'

const MAX_PAGES = 30
const isPicture = (f: FileInfo) => f.mime.startsWith('image/')

function Task({ item }: { item: Homework & { files: FileInfo[] } }) {
  if (!item.body && !item.files.length) return null
  return (
    <section className="card stack">
      <h2>Đề bài</h2>
      {item.body && <div><Rich text={item.body} /></div>}
      {item.files.filter(isPicture).map((f) => <a key={f.id} href={fileUrl(f.id)} target="_blank" rel="noopener noreferrer"><img className="photo" src={fileUrl(f.id)} alt={f.name} /></a>)}
      <FileList files={item.files.filter((f) => !isPicture(f))} />
    </section>
  )
}

function Pages({ files, onChange }: { files: FileInfo[]; onChange?: (files: FileInfo[]) => void }) {
  const move = (from: number, to: number) => {
    const next = [...files]
    next.splice(to, 0, ...next.splice(from, 1))
    onChange!(next)
  }
  return (
    <ol className="pages">
      {files.map((f, i) => (
        <li key={f.id}>
          <a href={fileUrl(f.id)} target="_blank" rel="noopener noreferrer" aria-label={`Mở trang ${i + 1}`}>
            {isPicture(f) ? <img src={fileUrl(f.id)} alt={`Trang ${i + 1}`} /> : <span className="doc"><FileText size={30} aria-hidden="true" />{f.name}</span>}
          </a>
          <b className="tag">{i + 1}</b>
          {onChange && (
            <div className="row">
              <button className="icon-btn" disabled={i === 0} aria-label={`Chuyển trang ${i + 1} lên trước`} title="Lên trước" onClick={() => move(i, i - 1)}><ArrowLeft size={18} /></button>
              <button className="icon-btn" aria-label={`Bỏ trang ${i + 1}`} title="Bỏ trang này" onClick={() => onChange(files.filter((x) => x !== f))}><Trash2 size={18} /></button>
              <button className="icon-btn" disabled={i === files.length - 1} aria-label={`Chuyển trang ${i + 1} ra sau`} title="Ra sau" onClick={() => move(i, i + 1)}><ArrowRight size={18} /></button>
            </div>
          )}
        </li>
      ))}
    </ol>
  )
}

/** Every photo is saved to the server as soon as it is up: phones often reload the page while the camera is open. */
function WorkEditor({ item, onDone }: { item: HomeworkDetails; onDone: () => void }) {
  const client = useQueryClient()
  const { busy, run } = useAction()
  const submitted = Boolean(item.work?.submittedAt)
  const [draft, setDraft] = useState({ files: item.work?.files ?? [], note: item.work?.note ?? '' })
  const [sending, setSending] = useState(0)
  const [failed, setFailed] = useState<{ file: File; reason: string }[]>([])
  const [saved, setSaved] = useState<'yes' | 'no' | 'error'>(draft.files.length || draft.note ? 'yes' : 'no')
  const latest = useRef(draft)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const typing = useRef<number>(undefined)
  const hasWork = draft.files.length > 0 || draft.note.trim() !== ''

  useEffect(() => {
    if (!sending) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [sending])

  function send(submit: boolean) {
    clearTimeout(typing.current)
    // One at a time, each with the newest pages, so an older save never lands on top of a newer one.
    const job = queue.current.then(async () => {
      const { files, note } = latest.current
      // Work already handed in stays as it was until there is something to replace it with.
      if (submitted && !submit && !files.length && !note.trim()) return
      await api.put(`/homework/${item.id}/work`, { fileIds: files.map((f) => f.id), note, submit })
      client.setQueryData<HomeworkDetails>(['homework-one', item.id], (old) => old && { ...old, work: { ...emptyWork, ...old.work, files, note } })
      void client.invalidateQueries({ queryKey: ['homework'] })
    })
    queue.current = job.then(() => setSaved('yes'), () => setSaved('error'))
    return job
  }
  function change(part: Partial<typeof draft>) {
    latest.current = { ...latest.current, ...part }
    setDraft(latest.current)
    setSaved('no')
  }

  async function add(files: File[]) {
    const room = MAX_PAGES - latest.current.files.length - sending
    if (files.length > room) toast(`Mỗi bài tối đa ${MAX_PAGES} trang`, true)
    const list = files.slice(0, Math.max(0, room))
    setSending((n) => n + list.length)
    for (const file of list) {
      try {
        const info = await uploadPicture(file)
        change({ files: [...latest.current.files, info] })
        send(false).catch(() => {})
      } catch (error) {
        setFailed((all) => [...all, { file, reason: (error as Error).message }])
      } finally {
        setSending((n) => n - 1)
      }
    }
  }
  function pick(event: ChangeEvent<HTMLInputElement>) {
    const files = [...event.currentTarget.files!]
    event.currentTarget.value = ''
    void add(files)
  }
  function retry() {
    setFailed([])
    void add(failed.map((f) => f.file))
  }

  return (
    <section className="card stack">
      <div className="row between">
        <h2>Bài làm của bạn</h2>
        <span className="muted small" role="status">
          {sending ? `Đang tải lên ${sending} trang…` : saved === 'error' ? 'Chưa lưu được, hãy kiểm tra mạng' : hasWork && saved === 'yes' ? (submitted ? 'Đã lưu' : 'Đã lưu nháp') : ''}
        </span>
      </div>
      {!draft.files.length && !sending && <p className="muted">Chụp từng trang vở, để trang nằm trọn trong khung và đủ sáng.</p>}
      <Pages files={draft.files} onChange={(files) => { change({ files }); send(false).catch(() => {}) }} />
      {failed.length > 0 && (
        <div className="notice bad row between">
          <span>{failed.length} trang chưa tải lên được. {failed[0]!.reason}</span>
          <span className="row"><button className="btn small" onClick={retry}>Thử lại</button><button className="icon-btn" aria-label="Bỏ các trang lỗi" onClick={() => setFailed([])}><X size={17} /></button></span>
        </div>
      )}
      <div className="pickers">
        <label className="btn big touch-only"><Camera size={22} />{draft.files.length ? 'Chụp trang tiếp' : 'Chụp ảnh bài làm'}<input className="sr-only" type="file" accept="image/*" capture="environment" onChange={pick} /></label>
        <label className="btn big"><ImagePlus size={22} />Chọn ảnh hoặc tệp<input className="sr-only" type="file" multiple accept="image/*,.pdf,.docx" onChange={pick} /></label>
      </div>
      <Field label="Lời nhắn cho giáo viên" hint="Không bắt buộc. Bài ngắn thì gõ luôn lời giải vào đây cũng được.">
        <textarea className="input" value={draft.note} maxLength={2000} onChange={(e) => {
          change({ note: e.target.value })
          clearTimeout(typing.current)
          typing.current = window.setTimeout(() => send(false).catch(() => {}), 800)
        }} />
      </Field>
      <button className="btn primary big" disabled={busy || sending > 0 || !hasWork} onClick={async () => {
        if (await run(() => send(true), submitted ? 'Đã nộp lại bài' : 'Đã nộp bài')) onDone()
      }}>{sending ? 'Đợi ảnh tải xong…' : submitted ? 'Nộp lại' : draft.files.length ? `Nộp bài (${draft.files.length} trang)` : 'Nộp bài'}</button>
      {!submitted && item.dueAt && !item.allowLate && !item.work?.redo && <p className="muted small">Đến hạn mà bạn chưa bấm nộp thì phần đã lưu sẽ tự nộp.</p>}
    </section>
  )
}

const emptyWork: HomeworkWork = { files: [], note: '', submittedAt: null, redo: false, score: null, comment: '', gradedAt: null }

function StudentView({ item }: { item: HomeworkDetails }) {
  const [editing, setEditing] = useState(false)
  const work = item.work ?? emptyWork
  const showEditor = item.canEdit && (!work.submittedAt || editing)
  return (
    <>
      {work.redo && !work.submittedAt && <div className="notice warn"><b>Giáo viên muốn bạn làm lại bài này.</b>{work.comment && <p className="pre">{work.comment}</p>}</div>}
      {work.gradedAt && (
        <section className="card stack">
          <h2>Kết quả</h2>
          {work.score !== null && <p className="stat"><b>{formatNumber(work.score)}/10</b></p>}
          {work.comment ? <p className="pre">{work.comment}</p> : work.score === null && <p>Giáo viên đã xem bài của bạn.</p>}
        </section>
      )}
      <Task item={item} />
      {showEditor ? <WorkEditor item={item} onDone={() => setEditing(false)} /> : work.submittedAt ? (
        <section className="card stack">
          {!work.gradedAt && (
            <div className="handed-in">
              <img src={success} alt="" />
              <div><h2>Đã nộp bài</h2><p className="muted">Lúc {formatDateTime(work.submittedAt)}. {item.canEdit ? 'Bạn còn sửa được cho tới khi hết hạn hoặc giáo viên chấm.' : 'Chờ giáo viên chấm nhé.'}</p></div>
              {item.canEdit && <button className="btn" onClick={() => setEditing(true)}><Pencil size={16} />Sửa bài làm</button>}
            </div>
          )}
          {work.gradedAt && <h2>Bài làm của bạn</h2>}
          <Pages files={work.files} />
          {work.note && <p className="notice pre">{work.note}</p>}
        </section>
      ) : <p className="notice">Bài này đã đóng và bạn chưa nộp.</p>}
    </>
  )
}

function Marking({ item, index, onOpen }: { item: HomeworkOfTeacher; index: number; onOpen: (studentId?: string) => void }) {
  const { busy, run } = useAction()
  const work = item.works[index]!
  const next = [...item.works.slice(index + 1), ...item.works.slice(0, index)].find((w) => !w.gradedAt)
  async function mark(form: HTMLFormElement, redo: boolean) {
    const data = new FormData(form)
    const score = String(data.get('score'))
    const body = { score: score && !redo ? Number(score) : null, comment: data.get('comment'), redo }
    if (await run(() => api.put(`/homework/${item.id}/works/${work.studentId}`, body), redo ? `Đã trả bài cho ${work.name}` : `Đã chấm bài của ${work.name}`)) onOpen(next?.studentId)
  }
  return (
    <div className="with-rail">
      <section className="stack">
        {work.files.map((f, i) => isPicture(f)
          ? <a key={f.id} href={fileUrl(f.id)} target="_blank" rel="noopener noreferrer"><img className="photo" src={fileUrl(f.id)} alt={`Trang ${i + 1}`} /></a>
          : <div key={f.id} className="card"><FileList files={[f]} /></div>)}
        {work.note && <p className="card pre">{work.note}</p>}
      </section>
      <form className="card stack rail-form" onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); void mark(e.currentTarget, false) }}>
        <div>
          <h2>{work.name}</h2>
          <p className="muted small">Nộp {formatDateTime(work.submittedAt)} {work.late && <span className="tag warn">Nộp trễ</span>}</p>
        </div>
        <Field label="Điểm trên 10" hint="Để trống nếu chỉ nhận xét."><input className="input" name="score" type="number" min={0} max={10} step="any" inputMode="decimal" defaultValue={work.score ?? ''} /></Field>
        <Field label="Nhận xét"><textarea className="input" name="comment" defaultValue={work.comment} maxLength={2000} /></Field>
        <button className="btn primary" disabled={busy}>{next ? 'Lưu và chấm bài tiếp' : 'Lưu điểm'}</button>
        <button type="button" className="btn quiet" disabled={busy} onClick={(e) => mark(e.currentTarget.form!, true)}>Trả lại để làm lại</button>
        <div className="row between">
          <button type="button" className="icon-btn" disabled={index === 0} aria-label="Bài trước" title="Bài trước" onClick={() => onOpen(item.works[index - 1]!.studentId)}><ArrowLeft size={18} /></button>
          <span className="muted small number">Bài {index + 1}/{item.works.length}</span>
          <button type="button" className="icon-btn" disabled={index === item.works.length - 1} aria-label="Bài sau" title="Bài sau" onClick={() => onOpen(item.works[index + 1]!.studentId)}><ArrowRight size={18} /></button>
        </div>
      </form>
    </div>
  )
}

function TeacherView({ item }: { item: HomeworkOfTeacher }) {
  const [params, setParams] = useSearchParams()
  const index = item.works.findIndex((w) => w.studentId === params.get('hs'))
  const open = (studentId?: string) => {
    setParams(studentId ? { hs: studentId } : {})
    scrollTo(0, 0)
  }
  if (index >= 0) return <Marking key={item.works[index]!.studentId} item={item} index={index} onOpen={open} />
  const waiting = item.works.find((w) => !w.gradedAt)
  return (
    <>
      <section className="card">
        <div className="row between">
          <h2>Đã nộp ({item.works.length})</h2>
          {waiting && <button className="btn primary" onClick={() => open(waiting.studentId)}>Chấm bài<ArrowRight size={17} /></button>}
        </div>
        {item.works.length ? (
          <ul className="list">
            {item.works.map((w) => (
              <li key={w.studentId}>
                <div className="grow">
                  <Link className="title" to={`?hs=${w.studentId}`}>{w.name}</Link>
                  <div className="muted small">{formatDateTime(w.submittedAt)}{w.files.length > 0 && ` · ${w.files.length} trang`}</div>
                </div>
                {w.late && <span className="tag warn">Nộp trễ</span>}
                {!w.gradedAt ? <span className="tag">Chờ chấm</span> : w.score === null ? <span className="tag good">Đã nhận xét</span> : <span className="tag accent number">{formatNumber(w.score)}/10</span>}
              </li>
            ))}
          </ul>
        ) : <p className="muted">Chưa có học sinh nào nộp.</p>}
      </section>
      {item.missing.length > 0 && (
        <section className="card stack">
          <h2>Chưa nộp ({item.missing.length})</h2>
          <div className="row">{item.missing.map((s) => <span key={s.id} className={`tag ${s.redo ? 'warn' : ''}`}>{s.name}{s.redo && ' (đang làm lại)'}</span>)}</div>
        </section>
      )}
      <Task item={item} />
    </>
  )
}

export function HomeworkPage() {
  const { id } = useParams()
  const student = useUser().role === 'student'
  const marking = useSearchParams()[0].has('hs')
  const navigate = useNavigate()
  const { busy, run } = useAction()
  const [dialog, setDialog] = useState<'edit' | 'delete'>()
  const query = useQuery({ queryKey: ['homework-one', id], queryFn: () => api.get<HomeworkDetails & HomeworkOfTeacher>(`/homework/${id}`) })
  return (
    <Load query={query}>
      {(item) => (
        <div className="stack loose">
          <header className="row between">
            <div className="grow">
              <Link className="back" to={marking ? `/bai-tap/${id}` : '/bai-tap'}><ArrowLeft size={17} />{marking ? 'Danh sách bài nộp' : 'Bài tập về nhà'}</Link>
              <h1>{item.title}</h1>
              <p className="muted">{item.className} · {dueText(item.dueAt)}{!item.allowLate && item.dueAt && ' · không nhận bài trễ'}</p>
            </div>
            {!student && !marking && item.canEdit && (
              <div className="row">
                <button className="icon-btn" aria-label="Sửa bài tập" title="Sửa bài tập" onClick={() => setDialog('edit')}><Pencil size={18} /></button>
                <button className="icon-btn" aria-label="Xoá bài tập" title="Xoá bài tập" onClick={() => setDialog('delete')}><Trash2 size={18} /></button>
              </div>
            )}
          </header>
          {student ? <StudentView key={item.id} item={item} /> : <TeacherView item={item} />}
          {dialog === 'edit' && <HomeworkForm item={item} onClose={() => setDialog(undefined)} />}
          {dialog === 'delete' && (
            <Confirm title="Xoá bài tập này?" text={`Bài làm và điểm của ${item.works.length} học sinh đã nộp cũng bị xoá, không lấy lại được.`} action="Xoá bài tập" busy={busy} onClose={() => setDialog(undefined)}
              onConfirm={async () => { if (await run(async () => { await api.del(`/homework/${id}`); navigate('/bai-tap') }, 'Đã xoá bài tập')) setDialog(undefined) }} />
          )}
        </div>
      )}
    </Load>
  )
}
