import { useQuery } from '@tanstack/react-query'
import { ChartColumn, CopyPlus, Plus, Search, Send, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, type ExamInfo } from '../api.ts'
import emptyExam from '../assets/empty-exam.webp'
import { formatDay } from '../format.ts'
import { useUser } from '../session.ts'
import { Confirm, Dialog, Empty, Field, Load, useAction } from '../ui.tsx'
import { AssignDialog } from './assign-dialog.tsx'

function CreateExam({ onClose }: { onClose: () => void }) {
  const { busy, run } = useAction()
  const navigate = useNavigate()
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = Object.fromEntries(new FormData(event.currentTarget))
    let id = ''
    const body = { ...form, grade: Number(form.grade), description: '', questions: [] }
    if (await run(async () => { id = (await api.post<{ id: string }>('/exams', body)).id })) navigate(`/de/${id}`)
  }
  return (
    <Dialog title="Tạo đề" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label="Tên đề"><input className="input" name="title" required maxLength={200} autoFocus placeholder="Kiểm tra cuối học kì 1" /></Field>
        <div className="two">
          <Field label="Môn học"><input className="input" name="subject" defaultValue="Toán" required maxLength={40} /></Field>
          <Field label="Khối"><input className="input" name="grade" type="number" min={1} max={13} defaultValue={12} required /></Field>
        </div>
        <p className="muted small">Ở bước sau bạn gõ từng câu, dán văn bản hoặc nhập cả đề từ file Word.</p>
        <div><button className="btn primary" disabled={busy}>Tạo đề</button></div>
      </form>
    </Dialog>
  )
}

export function ExamsPage() {
  const user = useUser()
  const query = useQuery({ queryKey: ['exams'], queryFn: () => api.get<ExamInfo[]>('/exams') })
  const { busy, run } = useAction()
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(false)
  const [assigning, setAssigning] = useState<ExamInfo>()
  const [removing, setRemoving] = useState<ExamInfo>()
  return (
    <div className="stack loose">
      <div className="row between"><h1>Kho đề</h1><button className="btn primary" onClick={() => setCreating(true)}><Plus size={18} />Tạo đề</button></div>
      <Load query={query}>
        {(all) => {
          if (!all.length) return <div className="card"><Empty image={emptyExam} title="Kho đề còn trống" text="Tạo đề rồi gõ câu hỏi, hoặc nhập cả đề từ file Word có gạch chân đáp án."><button className="btn primary" onClick={() => setCreating(true)}>Tạo đề đầu tiên</button></Empty></div>
          const items = all.filter((e) => `${e.title} ${e.subject}`.toLowerCase().includes(search.toLowerCase()))
          return (
            <>
              <div className="search"><Search size={17} /><input className="input" type="search" aria-label="Tìm đề" placeholder="Tìm đề" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
              <div className="card">
                <ul className="list">
                  {items.map((e) => (
                    <li key={e.id}>
                      <div className="grow">
                        <Link className="title" to={`/de/${e.id}`}>{e.title}</Link>
                        <div className="muted small">{e.subject} · Khối {e.grade} · {e.questions} câu · sửa {formatDay(e.updatedAt)}{e.assignments > 0 && ` · đã giao ${e.assignments} lần`}{user.role === 'admin' && ` · ${e.owner}`}</div>
                      </div>
                      {e.assignments > 0 && <Link className="btn small quiet" to={`/bai-giao?de=${e.id}`}><ChartColumn size={15} />Kết quả</Link>}
                      <button className="btn small" disabled={!e.questions} onClick={() => setAssigning(e)}><Send size={15} />Giao đề</button>
                      <button className="icon-btn" disabled={busy} aria-label={`Nhân bản ${e.title}`} title="Nhân bản" onClick={() => run(() => api.post(`/exams/${e.id}/copy`), 'Đã nhân bản đề')}><CopyPlus size={17} /></button>
                      <button className="icon-btn" aria-label={`Xoá ${e.title}`} title="Xoá" onClick={() => setRemoving(e)}><Trash2 size={17} /></button>
                    </li>
                  ))}
                </ul>
                {!items.length && <p className="muted">Không có đề nào khớp “{search}”.</p>}
              </div>
            </>
          )
        }}
      </Load>
      {creating && <CreateExam onClose={() => setCreating(false)} />}
      {assigning && <AssignDialog exam={assigning} onClose={() => setAssigning(undefined)} />}
      {removing && (
        <Confirm title="Xoá đề?" text={`“${removing.title}” sẽ bị xoá hẳn, không khôi phục được.`} action="Xoá đề" busy={busy} onClose={() => setRemoving(undefined)}
          onConfirm={async () => { if (await run(() => api.del(`/exams/${removing.id}`), 'Đã xoá đề')) setRemoving(undefined) }} />
      )}
    </div>
  )
}
