import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Copy, KeyRound, Search, UserPlus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Navigate, useSearchParams } from 'react-router'
import { api, type Account, type AuditEntry, type Overview, type Paged, type Role } from '../api.ts'
import { formatDateTime, formatDay, formatNumber, formatSize } from '../format.ts'
import { useUser } from '../session.ts'
import { roleNames } from '../shell.tsx'
import { Choices, Confirm, copy, Dialog, Field, Load, Pager, Tabs, useAction } from '../ui.tsx'

const roleOptions = (Object.keys(roleNames) as Role[]).map((value) => ({ value, label: roleNames[value] }))
const actionNames: Record<string, string> = {
  login: 'Đăng nhập', 'login.fail': 'Đăng nhập sai', 'password.change': 'Đổi mật khẩu', 'user.register': 'Đăng ký', 'user.create': 'Tạo tài khoản',
  'user.update': 'Sửa tài khoản', 'user.reset_password': 'Cấp lại mật khẩu', 'class.archive': 'Lưu trữ lớp', 'class.restore': 'Mở lại lớp',
  'class.approve_member': 'Duyệt học sinh vào lớp', 'class.reject_member': 'Từ chối học sinh', 'class.remove_member': 'Đưa học sinh khỏi lớp',
  'class.add_teacher': 'Thêm giáo viên vào lớp', 'class.remove_teacher': 'Đưa giáo viên khỏi lớp', 'exam.delete': 'Xoá đề', 'assignment.create': 'Giao đề', 'assignment.delete': 'Xoá bài giao',
  'attempt.mark': 'Chấm tự luận', 'material.delete': 'Xoá tài liệu', 'homework.mark': 'Chấm bài tập', 'homework.redo': 'Trả bài tập làm lại', 'homework.delete': 'Xoá bài tập', 'agent.connect': 'Kết nối AI', 'agent.disconnect': 'Ngắt kết nối AI', 'agent.write': 'AI thực hiện',
}

function OverviewCards() {
  const query = useQuery({ queryKey: ['overview'], queryFn: () => api.get<Overview>('/admin/overview') })
  return (
    <Load query={query}>
      {(o) => (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(9rem, 1fr))' }}>
          {([['Giáo viên', formatNumber(o.teachers)], ['Học sinh', formatNumber(o.students)], ['Chờ duyệt', formatNumber(o.pending)], ['Lớp đang mở', formatNumber(o.classes)], ['Đề', formatNumber(o.exams)], ['Bài đã nộp', formatNumber(o.attempts)], ['Tệp lưu trữ', formatSize(o.storageBytes)]] as const).map(([label, value]) => (
            <div key={label} className="card stat"><b>{value}</b><span className="muted small">{label}</span></div>
          ))}
        </div>
      )}
    </Load>
  )
}

function PasswordOnce({ email, password, onClose }: { email: string; password: string; onClose: () => void }) {
  return (
    <Dialog title="Mật khẩu tạm" onClose={onClose}>
      <div className="stack">
        <p>Gửi riêng cho <b>{email}</b>. Mật khẩu chỉ hiện một lần này, và người dùng phải đổi khi đăng nhập.</p>
        <div className="row"><span className="code">{password}</span><button className="btn small" onClick={() => copy(password, 'mật khẩu tạm')}><Copy size={15} />Sao chép</button></div>
      </div>
    </Dialog>
  )
}

function Accounts() {
  const me = useUser()
  const { busy, run } = useAction()
  const [filter, setFilter] = useState({ q: '', role: '', status: '', page: 1 })
  const [creating, setCreating] = useState(false)
  const [role, setRole] = useState<Role>('teacher')
  const [resetting, setResetting] = useState<Account>()
  const [issued, setIssued] = useState<{ email: string; password: string }>()
  const search = new URLSearchParams(Object.entries(filter).map(([k, v]) => [k, String(v)])).toString()
  const query = useQuery({ queryKey: ['accounts', search], queryFn: () => api.get<Paged<'users', Account>>(`/admin/users?${search}`), placeholderData: keepPreviousData })
  const update = (user: Account, change: Partial<Account>, message: string) => run(() => api.patch(`/admin/users/${user.id}`, change), message)

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const { email, name } = Object.fromEntries(new FormData(event.currentTarget)) as { email: string; name: string }
    await run(async () => {
      const { password } = await api.post<{ password: string }>('/admin/users', { email, name, role })
      setCreating(false)
      setIssued({ email, password })
    })
  }

  return (
    <div className="card stack">
      <div className="row between">
        <div className="search"><Search size={17} /><input className="input" type="search" aria-label="Tìm tài khoản" placeholder="Tên hoặc email" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value, page: 1 })} /></div>
        <div className="row">
          <select className="input" style={{ width: 'auto' }} aria-label="Lọc vai trò" value={filter.role} onChange={(e) => setFilter({ ...filter, role: e.target.value, page: 1 })}>
            <option value="">Mọi vai trò</option>{roleOptions.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
          <select className="input" style={{ width: 'auto' }} aria-label="Lọc trạng thái" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value, page: 1 })}>
            <option value="">Mọi trạng thái</option><option value="pending">Chờ duyệt</option><option value="active">Đang hoạt động</option><option value="disabled">Đã khoá</option>
          </select>
          <button className="btn primary" onClick={() => setCreating(true)}><UserPlus size={17} />Tạo tài khoản</button>
        </div>
      </div>
      <Load query={query}>
        {({ users, total, pageSize }) => (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Tài khoản</th><th>Vai trò</th><th>Trạng thái</th><th>Ngày tạo</th><th /></tr></thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td><b>{u.name}</b><div className="muted small">{u.email}</div></td>
                      <td>
                        <select className="input" style={{ width: 'auto' }} aria-label={`Vai trò của ${u.name}`} value={u.role} disabled={busy || u.id === me.id} onChange={(e) => update(u, { role: e.target.value as Role }, 'Đã đổi vai trò')}>
                          {roleOptions.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                        </select>
                      </td>
                      <td>{u.status === 'active' ? <span className="tag good">Đang hoạt động</span> : u.status === 'pending' ? <span className="tag warn">Chờ duyệt</span> : <span className="tag bad">Đã khoá</span>}</td>
                      <td className="number">{formatDay(u.createdAt)}</td>
                      <td className="right">
                        {u.id !== me.id && (
                          <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                            {u.status === 'active'
                              ? <button className="btn quiet small" disabled={busy} onClick={() => update(u, { status: 'disabled' }, 'Đã khoá tài khoản')}>Khoá</button>
                              : <button className="btn primary small" disabled={busy} onClick={() => update(u, { status: 'active' }, u.status === 'pending' ? 'Đã duyệt tài khoản' : 'Đã mở khoá')}>{u.status === 'pending' ? 'Duyệt' : 'Mở khoá'}</button>}
                            <button className="icon-btn" aria-label={`Cấp lại mật khẩu cho ${u.name}`} title="Cấp lại mật khẩu" onClick={() => setResetting(u)}><KeyRound size={17} /></button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!users.length && <p className="muted">Không có tài khoản nào khớp bộ lọc.</p>}
            <Pager page={filter.page} total={total} pageSize={pageSize} onChange={(page) => setFilter({ ...filter, page })} />
          </>
        )}
      </Load>
      {creating && (
        <Dialog title="Tạo tài khoản" onClose={() => setCreating(false)}>
          <form className="stack" onSubmit={create}>
            <Choices label="Vai trò" value={role} onChange={setRole} options={roleOptions} />
            <Field label="Họ và tên"><input className="input" name="name" required minLength={2} maxLength={80} /></Field>
            <Field label="Email"><input className="input" name="email" type="email" required /></Field>
            <div><button className="btn primary" disabled={busy}>Tạo tài khoản</button></div>
          </form>
        </Dialog>
      )}
      {resetting && (
        <Confirm title={`Cấp lại mật khẩu cho ${resetting.name}?`} text="Mật khẩu cũ hết dùng được và mọi thiết bị của người này bị đăng xuất." action="Cấp lại mật khẩu" busy={busy} onClose={() => setResetting(undefined)}
          onConfirm={() => run(async () => {
            const { password } = await api.post<{ password: string }>(`/admin/users/${resetting.id}/reset-password`)
            setIssued({ email: resetting.email, password })
            setResetting(undefined)
          })} />
      )}
      {issued && <PasswordOnce {...issued} onClose={() => setIssued(undefined)} />}
    </div>
  )
}

function AuditLog() {
  const [page, setPage] = useState(1)
  const query = useQuery({ queryKey: ['audit', page], queryFn: () => api.get<Paged<'entries', AuditEntry>>(`/admin/audit?page=${page}`), placeholderData: keepPreviousData })
  return (
    <Load query={query}>
      {({ entries, total, pageSize }) => (
        <div className="card stack">
          <div className="table-wrap">
            <table>
              <thead><tr><th>Lúc</th><th>Ai</th><th>Việc</th><th>Chi tiết</th><th>Địa chỉ IP</th></tr></thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id}><td className="number">{formatDateTime(e.at)}</td><td>{e.actor ?? '–'}</td><td>{actionNames[e.action] ?? e.action}</td><td className="small pre">{e.target}</td><td className="number small">{e.ip}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} total={total} pageSize={pageSize} onChange={setPage} />
        </div>
      )}
    </Load>
  )
}

export function AdminPage() {
  const user = useUser()
  const [params, setParams] = useSearchParams()
  const tab = params.get('muc') === 'nhat-ky' ? 'nhat-ky' : 'tai-khoan'
  if (user.role !== 'admin') return <Navigate to="/" replace />
  return (
    <div className="stack loose">
      <h1>Quản trị</h1>
      <OverviewCards />
      <Tabs value={tab} onChange={(muc) => setParams({ muc }, { replace: true })} options={[{ value: 'tai-khoan', label: 'Tài khoản' }, { value: 'nhat-ky', label: 'Nhật ký hệ thống' }]} />
      {tab === 'tai-khoan' ? <Accounts /> : <AuditLog />}
    </div>
  )
}
