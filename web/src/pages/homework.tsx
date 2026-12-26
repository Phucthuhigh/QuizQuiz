import { useQuery } from '@tanstack/react-query'
import { Paperclip, Plus, X } from 'lucide-react'
import { useState, type ChangeEvent, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api, fileUrl, type ClassInfo, type FileInfo, type HomeworkDetails, type StudentHomework, type TeacherHomework } from '../api.ts'
import emptyExam from '../assets/empty-exam.webp'
import { formatDateTime, formatNumber, fromLocalInput, toLocalInput } from '../format.ts'
import { uploadPicture } from '../pictures.ts'
import { useUser } from '../session.ts'
import { Dialog, Empty, Field, Load, toastError, useAction } from '../ui.tsx'
import { ClassPicker } from './materials.tsx'

const isPast = (iso: string | null) => iso !== null && new Date(iso).getTime() <= Date.now()
/** Still something for the student to hand in. */
export const isDue = (h: StudentHomework) => h.canEdit && !h.submittedAt
/** Soonest deadline first; work without one comes last. */
export const byDue = (a: { dueAt: string | null }, b: { dueAt: string | null }) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9')

export function dueText(dueAt: string | null): string {
  if (!dueAt) return 'Không có hạn'
  const hours = (new Date(dueAt).getTime() - Date.now()) / 3600_000
  if (hours <= 0) return `Hết hạn ${formatDateTime(dueAt)}`
  return hours >= 24 ? `Hạn ${formatDateTime(dueAt)}` : hours >= 1 ? `Còn ${Math.floor(hours)} giờ` : `Còn ${Math.ceil(hours * 60)} phút`
}

export function HomeworkTag({ item: h }: { item: StudentHomework }) {
  if (h.score !== null) return <span className="tag accent number">{formatNumber(h.score)}/10</span>
  if (h.gradedAt) return <span className="tag good">Đã chấm</span>
  if (h.submittedAt) return h.late ? <span className="tag warn">Nộp trễ</span> : <span className="tag good">Đã nộp</span>
  if (!h.canEdit) return <span className="tag">Không nộp</span>
  if (h.redo) return <span className="tag bad">Cần làm lại</span>
  if (isPast(h.dueAt)) return <span className="tag bad">Quá hạn</span>
  return h.pages ? <span className="tag warn">Chưa bấm nộp</span> : <span className="tag">Chưa nộp</span>
}

export function StudentHomeworkRows({ items }: { items: StudentHomework[] }) {
  return (
    <ul className="list">
      {items.map((h) => (
        <li key={h.id}>
          <div className="grow">
            <Link className="title" to={`/bai-tap/${h.id}`}>{h.title}</Link>
            <div className="muted small">{h.className} · {dueText(h.dueAt)}</div>
          </div>
          <HomeworkTag item={h} />
          {isDue(h) && <Link className="btn small primary" to={`/bai-tap/${h.id}`}>Nộp bài</Link>}
        </li>
      ))}
    </ul>
  )
}

export function TeacherHomeworkRows({ items }: { items: TeacherHomework[] }) {
  return (
    <ul className="list">
      {items.map((h) => (
        <li key={h.id}>
          <div className="grow">
            <Link className="title" to={`/bai-tap/${h.id}`}>{h.title}</Link>
            <div className="muted small">{h.className} · {dueText(h.dueAt)}</div>
          </div>
          {h.toGrade > 0 && <span className="tag warn">{h.toGrade} chờ chấm</span>}
          <span className="tag number">{h.submitted}/{h.students} đã nộp</span>
        </li>
      ))}
    </ul>
  )
}

export function FileList({ files, onRemove }: { files: FileInfo[]; onRemove?: (id: string) => void }) {
  if (!files.length) return null
  return (
    <ul className="stack tight">
      {files.map((f) => (
        <li key={f.id} className="row">
          <Paperclip size={16} aria-hidden="true" />
          <a className="grow" href={fileUrl(f.id)} target="_blank" rel="noopener noreferrer">{f.name}</a>
          {onRemove && <button type="button" className="icon-btn" aria-label={`Bỏ ${f.name}`} title="Bỏ tệp" onClick={() => onRemove(f.id)}><X size={17} /></button>}
        </li>
      ))}
    </ul>
  )
}

function tomorrowEvening(): string {
  const day = new Date()
  day.setDate(day.getDate() + 1)
  day.setHours(21, 0, 0, 0)
  return day.toISOString()
}

export function HomeworkForm({ item, classId, onClose }: { item?: HomeworkDetails; classId?: string; onClose: () => void }) {
  const { busy, run } = useAction()
  const classes = useQuery({ queryKey: ['classes'], queryFn: () => api.get<ClassInfo[]>('/classes') })
  const [classIds, setClassIds] = useState(classId ? [classId] : [])
  const [files, setFiles] = useState(item?.files ?? [])
  const [uploading, setUploading] = useState(false)

  async function attach(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    setUploading(true)
    try {
      for (const file of input.files!) {
        const info = await uploadPicture(file)
        setFiles((all) => [...all, info])
      }
    } catch (error) {
      toastError(error)
    } finally {
      input.value = ''
      setUploading(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const details = {
      title: data.get('title'), body: data.get('body'), fileIds: files.map((f) => f.id),
      dueAt: fromLocalInput(String(data.get('dueAt'))), allowLate: data.has('allowLate'),
    }
    const ok = await run(() => (item ? api.put(`/homework/${item.id}`, details) : api.post('/homework', { ...details, classIds })), item ? 'Đã lưu bài tập' : 'Đã giao bài tập')
    if (ok) onClose()
  }

  return (
    <Dialog title={item ? 'Sửa bài tập' : 'Giao bài tập về nhà'} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label="Tên bài tập"><input className="input" name="title" defaultValue={item?.title} required maxLength={200} placeholder="Bài 1 đến 5, trang 20" /></Field>
        <Field label="Lời dặn" hint="Công thức viết giữa hai dấu $, ví dụ $x^2$."><textarea className="input" name="body" defaultValue={item?.body} maxLength={5000} /></Field>
        <div className="stack tight">
          <span className="legend">Tệp đề bài</span>
          <FileList files={files} onRemove={(id) => setFiles(files.filter((f) => f.id !== id))} />
          <div><label className="btn small"><Paperclip size={15} />{uploading ? 'Đang tải…' : 'Đính kèm ảnh, PDF hoặc Word'}<input className="sr-only" type="file" multiple disabled={uploading} accept="image/*,.pdf,.docx" onChange={attach} /></label></div>
        </div>
        <Field label="Hạn nộp" hint="Để trống nếu không có hạn."><input className="input" name="dueAt" type="datetime-local" defaultValue={toLocalInput(item ? item.dueAt : tomorrowEvening())} /></Field>
        <label className="check">
          <input type="checkbox" name="allowLate" defaultChecked={item?.allowLate ?? true} />
          <span>Cho nộp trễ<br /><span className="muted small">Bài nộp sau hạn được đánh dấu “Nộp trễ”. Tắt đi thì đến hạn hệ thống tự nộp bản nháp rồi khoá.</span></span>
        </label>
        {!item && (
          <div className="stack tight">
            <span className="legend">Giao cho lớp</span>
            <Load query={classes}>{(all) => <ClassPicker classes={all.filter((c) => !c.archived)} value={classIds} onChange={setClassIds} />}</Load>
          </div>
        )}
        <div><button className="btn primary" disabled={busy || uploading || (!item && !classIds.length)}>{item ? 'Lưu bài tập' : 'Giao bài tập'}</button></div>
      </form>
    </Dialog>
  )
}

/** All homework, or that of one class. */
export function HomeworkBoard({ classId }: { classId?: string }) {
  const student = useUser().role === 'student'
  const [adding, setAdding] = useState(false)
  const query = useQuery({
    queryKey: ['homework', classId ?? 'all'],
    queryFn: () => api.get<(StudentHomework & TeacherHomework)[]>(classId ? `/homework?classId=${classId}` : '/homework'),
  })
  const addButton = !student && <button className="btn primary" onClick={() => setAdding(true)}><Plus size={17} />Giao bài tập</button>
  return (
    <div className="stack loose">
      <div className="row between">
        {classId ? <h2>Bài tập về nhà</h2> : <h1>Bài tập về nhà</h1>}
        {addButton}
      </div>
      <Load query={query}>
        {(items) => {
          if (!items.length) return <div className="card"><Empty image={emptyExam} title="Chưa có bài tập nào" text={student ? 'Bài tập giáo viên giao sẽ hiện ở đây. Bạn chỉ cần chụp ảnh vở rồi nộp.' : 'Giao bài cho lớp, học sinh chụp ảnh vở nộp lên và bạn chấm ngay tại đây.'} /></div>
          if (!student) return <div className="card"><TeacherHomeworkRows items={items} /></div>
          const due = items.filter(isDue).sort(byDue)
          const rest = items.filter((h) => !isDue(h))
          return (
            <>
              {due.length > 0 && <section className="card"><h2>Cần nộp</h2><StudentHomeworkRows items={due} /></section>}
              {rest.length > 0 && <section className="card"><h2>Đã nộp hoặc đã đóng</h2><StudentHomeworkRows items={rest} /></section>}
            </>
          )
        }}
      </Load>
      {adding && <HomeworkForm classId={classId} onClose={() => setAdding(false)} />}
    </div>
  )
}
