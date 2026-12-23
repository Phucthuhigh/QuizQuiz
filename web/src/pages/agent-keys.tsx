import { useQuery } from '@tanstack/react-query'
import { Copy, Plus, Unplug } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api, type AgentKey } from '../api.ts'
import { formatDateTime, formatDay } from '../format.ts'
import { useUser } from '../session.ts'
import { Choices, Confirm, copy, Dialog, Field, Load, useAction } from '../ui.tsx'

const endpoint = `${location.origin}/api/mcp`

/** One copyable value: an address, a key or a command. */
function Snippet({ label, text }: { label: string; text: string }) {
  return (
    <div className="stack tight">
      <div className="row between">
        <span className="legend">{label}</span>
        <button type="button" className="btn small quiet" onClick={() => copy(text, label.toLowerCase())}><Copy size={15} />Sao chép</button>
      </div>
      <code className="snippet">{text}</code>
    </div>
  )
}

function KeyOnce({ value, onClose }: { value: string; onClose: () => void }) {
  return (
    <Dialog title="Kết nối đã sẵn sàng" onClose={onClose}>
      <div className="stack">
        <p className="notice warn">Khoá chỉ hiện một lần này. Ai có khoá là dùng được, nên đừng gửi vào nhóm chat hay đưa lên GitHub.</p>
        <Snippet label="Lệnh cho Claude Code" text={`claude mcp add --transport http quizquiz ${endpoint} --header "Authorization: Bearer ${value}"`} />
        <Snippet label="Địa chỉ MCP" text={endpoint} />
        <Snippet label="Khoá" text={value} />
        <p className="muted small">AI khác hỗ trợ MCP qua HTTP: điền địa chỉ trên và gửi khoá trong header <b>Authorization: Bearer</b>.</p>
      </div>
    </Dialog>
  )
}

export function AgentKeys() {
  const user = useUser()
  const { busy, run } = useAction()
  const query = useQuery({ queryKey: ['agent-keys'], queryFn: () => api.get<AgentKey[]>('/agent-keys') })
  const [creating, setCreating] = useState(false)
  const [access, setAccess] = useState<'read' | 'write'>('read')
  const [days, setDays] = useState<'30' | '90' | '365'>('90')
  const [issued, setIssued] = useState<string>()
  const [removing, setRemoving] = useState<AgentKey>()

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const { name, password } = Object.fromEntries(new FormData(event.currentTarget))
    void run(async () => {
      const { key } = await api.post<{ key: string }>('/agent-keys', { name, password, canWrite: access === 'write', days: Number(days) })
      setIssued(key)
      setCreating(false)
    })
  }

  return (
    <section className="card stack">
      <div className="row between">
        <div>
          <h2>Kết nối AI</h2>
          <p className="muted small">Cho Claude, Codex, Cursor… xem lớp, soạn đề và đọc điểm thay bạn. AI không xoá được lớp, đề hay bài làm.</p>
        </div>
        <button className="btn" onClick={() => setCreating(true)}><Plus size={17} />Thêm kết nối</button>
      </div>
      <Load query={query}>
        {(keys) => keys.length === 0 ? <p className="muted">Chưa có AI nào được kết nối.</p> : (
          <ul className="list">
            {keys.map((k) => (
              <li key={k.id}>
                <div className="grow">
                  <b>{k.name}</b>
                  <p className="muted small">
                    {k.canWrite ? 'Xem, soạn, giao và chấm' : 'Chỉ xem'} · {k.lastUsedAt ? `Dùng lần cuối ${formatDateTime(k.lastUsedAt)}` : 'Chưa dùng'} · Hết hạn {formatDay(k.expiresAt)}
                  </p>
                </div>
                <button className="btn small quiet" onClick={() => setRemoving(k)}><Unplug size={15} />Ngắt</button>
              </li>
            ))}
          </ul>
        )}
      </Load>
      {creating && (
        <Dialog title="Thêm kết nối AI" onClose={() => setCreating(false)}>
          <form className="stack" onSubmit={create}>
            <input className="sr-only" type="email" autoComplete="username" value={user.email} readOnly tabIndex={-1} aria-hidden="true" />
            <Field label="Tên kết nối" hint="Để sau này biết cái nào mà ngắt.">
              <input className="input" name="name" required maxLength={60} placeholder="Claude trên laptop" />
            </Field>
            <Choices label="AI được làm gì" value={access} onChange={setAccess}
              options={[{ value: 'read', label: 'Chỉ xem' }, { value: 'write', label: 'Xem, soạn, giao và chấm' }]} />
            <Choices label="Hết hạn sau" value={days} onChange={setDays}
              options={[{ value: '30', label: '30 ngày' }, { value: '90', label: '90 ngày' }, { value: '365', label: '1 năm' }]} />
            <p className="notice">
              AI bạn kết nối sẽ đọc được tên, bài làm và điểm của học sinh{user.role === 'admin' && ' trong toàn hệ thống'}, cùng đáp án các đề. Email học sinh không được gửi đi.
            </p>
            <Field label="Mật khẩu của bạn">
              <input className="input" name="password" type="password" autoComplete="current-password" required />
            </Field>
            <div><button className="btn primary" disabled={busy}>Tạo khoá</button></div>
          </form>
        </Dialog>
      )}
      {issued && <KeyOnce value={issued} onClose={() => setIssued(undefined)} />}
      {removing && (
        <Confirm title={`Ngắt ${removing.name}?`} text="AI dùng khoá này mất quyền ngay lập tức. Muốn dùng lại thì tạo kết nối mới." action="Ngắt kết nối" busy={busy} onClose={() => setRemoving(undefined)}
          onConfirm={() => run(async () => { await api.del(`/agent-keys/${removing.id}`); setRemoving(undefined) }, 'Đã ngắt kết nối')} />
      )}
    </section>
  )
}
