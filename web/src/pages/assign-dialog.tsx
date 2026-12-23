import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api, type AssignmentSettings, type ClassInfo, type Reveal } from '../api.ts'
import { fromLocalInput, toLocalInput } from '../format.ts'
import { Choices, Dialog, Field, Load, useAction } from '../ui.tsx'
import { ClassPicker } from './materials.tsx'

const initial: AssignmentSettings = { opensAt: null, closesAt: null, durationMin: 90, maxAttempts: 1, shuffle: true, reveal: 'answers' }

export const revealOptions: { value: Reveal; label: string }[] = [
  { value: 'answers', label: 'Điểm và đáp án ngay' },
  { value: 'answers_after_close', label: 'Điểm ngay, đáp án khi đóng đề' },
  { value: 'score', label: 'Chỉ điểm' },
  { value: 'none', label: 'Không cho xem' },
]

/** Hands out an exam, or edits the settings of one already handed out. */
export function AssignDialog(props: { exam: { id: string; title: string }; assignment?: { id: string } & AssignmentSettings; onClose: () => void }) {
  const { exam, assignment, onClose } = props
  const navigate = useNavigate()
  const { busy, run } = useAction()
  const classes = useQuery({ queryKey: ['classes'], queryFn: () => api.get<ClassInfo[]>('/classes') })
  const [target, setTarget] = useState<'class' | 'link'>('class')
  const [classIds, setClassIds] = useState<string[]>([])
  const [s, setS] = useState<AssignmentSettings>(assignment ?? initial)
  const change = (part: Partial<AssignmentSettings>) => setS({ ...s, ...part })

  async function submit() {
    const { opensAt, closesAt, durationMin, maxAttempts, shuffle, reveal } = s
    const settings = { opensAt, closesAt, durationMin, maxAttempts, shuffle, reveal }
    if (assignment) {
      if (await run(() => api.put(`/assignments/${assignment.id}`, settings), 'Đã lưu cài đặt')) onClose()
      return
    }
    let ids: string[] = []
    const ok = await run(async () => {
      ids = (await api.post<{ ids: string[] }>('/assignments', { examId: exam.id, classIds: target === 'class' ? classIds : [], ...settings })).ids
    }, 'Đã giao đề')
    if (ok) navigate(ids.length === 1 ? `/bai-giao/${ids[0]}` : '/bai-giao')
  }

  return (
    <Dialog title={assignment ? 'Cài đặt bài giao' : `Giao “${exam.title}”`} onClose={onClose}>
      <form className="stack loose" onSubmit={(e) => { e.preventDefault(); void submit() }}>
        {!assignment && (
          <div className="stack">
            <Choices label="Giao cho" value={target} onChange={setTarget} options={[{ value: 'class', label: 'Lớp học' }, { value: 'link', label: 'Ai có link' }]} />
            {target === 'class'
              ? <Load query={classes}>{(all) => <ClassPicker classes={all.filter((c) => !c.archived)} value={classIds} onChange={setClassIds} />}</Load>
              : <p className="muted small">Mọi học sinh có tài khoản QuizQuiz mở được đề bằng link hoặc mã đề.</p>}
          </div>
        )}
        <div className="two">
          <Field label="Thời gian làm bài (phút)" hint="Để trống nếu không tính giờ.">
            <input className="input" type="number" min={1} max={600} value={s.durationMin ?? ''} onChange={(e) => change({ durationMin: e.target.value ? Number(e.target.value) : null })} />
          </Field>
          <Field label="Số lượt làm" hint="Để trống nếu không giới hạn.">
            <input className="input" type="number" min={1} max={100} value={s.maxAttempts ?? ''} onChange={(e) => change({ maxAttempts: e.target.value ? Number(e.target.value) : null })} />
          </Field>
          <Field label="Mở đề"><input className="input" type="datetime-local" value={toLocalInput(s.opensAt)} onChange={(e) => change({ opensAt: fromLocalInput(e.target.value) })} /></Field>
          <Field label="Đóng đề"><input className="input" type="datetime-local" value={toLocalInput(s.closesAt)} onChange={(e) => change({ closesAt: fromLocalInput(e.target.value) })} /></Field>
        </div>
        <Choices label="Sau khi nộp, học sinh xem được" value={s.reveal} onChange={(reveal) => change({ reveal })} options={revealOptions} />
        {s.reveal === 'answers' && s.maxAttempts !== 1 && <p className="notice warn small">Học sinh xem đáp án xong vẫn còn lượt làm lại. Hợp để luyện tập, không hợp để lấy điểm.</p>}
        <label className="check">
          <input type="checkbox" checked={s.shuffle} onChange={(e) => change({ shuffle: e.target.checked })} />
          <span>Đảo câu và đảo phương án<br /><span className="muted small">Mỗi học sinh một thứ tự riêng, các phần giữ nguyên vị trí.</span></span>
        </label>
        <div><button className="btn primary" disabled={busy || (!assignment && target === 'class' && !classIds.length)}>{assignment ? 'Lưu cài đặt' : 'Giao đề'}</button></div>
      </form>
    </Dialog>
  )
}
