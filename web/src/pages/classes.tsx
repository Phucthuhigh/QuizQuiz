import { useQuery } from '@tanstack/react-query'
import { Archive, ArchiveRestore, Check, Copy, Download, Pencil, Plus, RefreshCw, Trash2, UserMinus, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { api, type ClassDetail, type ClassInfo, type Gradebook, type Material, type Post, type StudentAssignment, type TeacherAssignment } from '../api.ts'
import emptyClass from '../assets/empty-class.webp'
import emptyExam from '../assets/empty-exam.webp'
import { downloadCsv, formatDateTime, formatNumber, monogram } from '../format.ts'
import { useUser } from '../session.ts'
import { Confirm, copy, Dialog, Empty, Field, Load, Tabs, toast, useAction } from '../ui.tsx'
import { StudentRows, TeacherRows } from './assignments.tsx'
import { HomeworkBoard } from './homework.tsx'
import { MaterialList } from './materials.tsx'

/** A stable colour offset per class, so each class keeps its own colour in any theme. */
const shiftOf = (id: string) => (parseInt(id.slice(0, 6), 16) % 6) * 25 - 60

function PendingTile({ info }: { info: ClassInfo }) {
  const { busy, run } = useAction()
  return (
    <div className="card class-tile">
      <div className="row between">
        <span className="monogram" style={{ '--shift': shiftOf(info.id) } as React.CSSProperties}>{monogram(info.name)}</span>
        <span className="tag warn">Chờ duyệt</span>
      </div>
      <div>
        <h3>{info.name}</h3>
        <p className="muted small">{info.subject} · Khối {info.grade} · {info.teacher}</p>
      </div>
      <div><button className="btn quiet small" disabled={busy} onClick={() => run(() => api.del(`/classes/${info.id}/membership`), 'Đã huỷ yêu cầu')}>Huỷ yêu cầu</button></div>
    </div>
  )
}

export function ClassTile({ info }: { info: ClassInfo }) {
  if (info.pending) return <PendingTile info={info} />
  return (
    <Link className="card class-tile" to={`/lop/${info.id}`}>
      <div className="row between">
        <span className="monogram" style={{ '--shift': shiftOf(info.id) } as React.CSSProperties}>{monogram(info.name)}</span>
        {info.archived ? <span className="tag">Đã lưu trữ</span> : !!info.waiting && <span className="tag warn">{info.waiting} chờ duyệt</span>}
      </div>
      <div>
        <h3>{info.name}</h3>
        <p className="muted small">{info.subject} · Khối {info.grade}</p>
        <p className="muted small">{info.students} học sinh · {info.teacher}</p>
      </div>
    </Link>
  )
}

function ClassForm({ info, onClose }: { info?: ClassInfo; onClose: () => void }) {
  const { busy, run } = useAction()
  const navigate = useNavigate()
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = Object.fromEntries(new FormData(event.currentTarget))
    const body = { ...form, grade: Number(form.grade) }
    if (info) {
      if (await run(() => api.put(`/classes/${info.id}`, body), 'Đã lưu lớp')) onClose()
      return
    }
    let id = ''
    if (await run(async () => { id = (await api.post<{ id: string }>('/classes', body)).id }, 'Đã tạo lớp')) navigate(`/lop/${id}`)
  }
  return (
    <Dialog title={info ? 'Sửa lớp' : 'Tạo lớp'} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label="Tên lớp"><input className="input" name="name" defaultValue={info?.name} placeholder="12A1 – Toán" required maxLength={80} autoFocus /></Field>
        <div className="two">
          <Field label="Môn học"><input className="input" name="subject" defaultValue={info?.subject ?? 'Toán'} required maxLength={40} /></Field>
          <Field label="Khối"><input className="input" name="grade" type="number" min={1} max={13} defaultValue={info?.grade ?? 12} required /></Field>
        </div>
        <Field label="Mô tả" hint="Học sinh trong lớp đọc được."><textarea className="input" name="description" defaultValue={info?.description} maxLength={500} /></Field>
        <div><button className="btn primary" disabled={busy}>{info ? 'Lưu lớp' : 'Tạo lớp'}</button></div>
      </form>
    </Dialog>
  )
}

export function JoinForm() {
  const { busy, run } = useAction()
  const navigate = useNavigate()
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const { code } = Object.fromEntries(new FormData(event.currentTarget))
    const form = event.currentTarget
    await run(async () => {
      const { id, pending } = await api.post<{ id: string; pending: boolean }>('/classes/join', { code })
      if (!pending) return navigate(`/lop/${id}`)
      form.reset()
      toast('Đã gửi yêu cầu. Giáo viên duyệt xong là bạn vào được lớp.')
    })
  }
  return (
    <form className="row" onSubmit={submit}>
      <input className="input code" style={{ width: '12rem' }} name="code" aria-label="Mã lớp" placeholder="MÃ LỚP" required maxLength={20} autoCapitalize="characters" autoComplete="off" />
      <button className="btn primary" disabled={busy}>Xin vào lớp</button>
    </form>
  )
}

export function ClassesPage() {
  const user = useUser()
  const student = user.role === 'student'
  const [creating, setCreating] = useState(false)
  const classes = useQuery({ queryKey: ['classes'], queryFn: () => api.get<ClassInfo[]>('/classes') })
  return (
    <div className="stack loose">
      <div className="row between">
        <h1>Lớp học</h1>
        {student ? <JoinForm /> : <button className="btn primary" onClick={() => setCreating(true)}><Plus size={18} />Tạo lớp</button>}
      </div>
      <Load query={classes}>
        {(all) => {
          const archived = all.filter((c) => c.archived)
          return (
            <>
              {all.length > archived.length
                ? <div className="grid">{all.filter((c) => !c.archived).map((c) => <ClassTile key={c.id} info={c} />)}</div>
                : <div className="card"><Empty image={emptyClass} title="Chưa có lớp nào" text={student ? 'Nhập mã lớp mà giáo viên gửi cho bạn ở ô phía trên.' : 'Tạo lớp rồi gửi mã lớp cho học sinh.'} /></div>}
              {archived.length > 0 && <section className="stack"><h2>Đã lưu trữ</h2><div className="grid">{archived.map((c) => <ClassTile key={c.id} info={c} />)}</div></section>}
            </>
          )
        }}
      </Load>
      {creating && <ClassForm onClose={() => setCreating(false)} />}
    </div>
  )
}

function Board({ classId, posts, teaches }: { classId: string; posts: Post[]; teaches: boolean }) {
  const { busy, run } = useAction()
  const [body, setBody] = useState('')
  const [removing, setRemoving] = useState<Post>()
  return (
    <div className="stack">
      {teaches && (
        <form className="card stack" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post(`/classes/${classId}/posts`, { body }), 'Đã đăng thông báo')) setBody('') }}>
          <Field label="Thông báo cho lớp"><textarea className="input" value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} required placeholder="Nhắc lịch học, dặn dò bài tập…" /></Field>
          <div><button className="btn primary" disabled={busy || !body.trim()}>Đăng thông báo</button></div>
        </form>
      )}
      {posts.map((p) => (
        <article key={p.id} className="card stack tight">
          <div className="row between">
            <span className="muted small"><b>{p.author}</b> · {formatDateTime(p.createdAt)}</span>
            {teaches && <button className="icon-btn" aria-label="Xoá thông báo" onClick={() => setRemoving(p)}><Trash2 size={17} /></button>}
          </div>
          <p className="pre">{p.body}</p>
        </article>
      ))}
      {!posts.length && <p className="muted">{teaches ? 'Chưa có thông báo nào. Thông báo đầu tiên sẽ hiện ở đây cho cả lớp.' : 'Giáo viên chưa đăng thông báo nào.'}</p>}
      {removing && (
        <Confirm title="Xoá thông báo?" text="Cả lớp sẽ không còn thấy thông báo này." action="Xoá thông báo" busy={busy} onClose={() => setRemoving(undefined)}
          onConfirm={async () => { if (await run(() => api.del(`/classes/${classId}/posts/${removing.id}`), 'Đã xoá thông báo')) setRemoving(undefined) }} />
      )}
    </div>
  )
}

function ClassAssignments({ classId, teaches }: { classId: string; teaches: boolean }) {
  const query = useQuery({ queryKey: ['assignments', classId], queryFn: () => api.get<(StudentAssignment & TeacherAssignment)[]>(`/assignments?classId=${classId}`) })
  return (
    <Load query={query}>
      {(items) => (
        <div className="card">
          {!items.length
            ? <Empty image={emptyExam} title="Chưa có bài nào" text={teaches ? 'Mở kho đề, chọn một đề rồi giao cho lớp này.' : 'Bài giáo viên giao sẽ hiện ở đây.'}>{teaches && <Link className="btn primary" to="/de">Mở kho đề</Link>}</Empty>
            : teaches ? <TeacherRows items={items} /> : <StudentRows items={items} />}
        </div>
      )}
    </Load>
  )
}

function JoinRequests({ classId, requests }: { classId: string; requests: Gradebook['requests'] }) {
  const { busy, run } = useAction()
  if (!requests.length) return null
  const approve = (list: Gradebook['requests'], done: string) => run(() => api.post(`/classes/${classId}/members`, { studentIds: list.map((s) => s.id) }), done)
  return (
    <section className="card">
      <div className="row between">
        <h2>{requests.length} học sinh chờ duyệt</h2>
        {requests.length > 1 && <button className="btn small primary" disabled={busy} onClick={() => approve(requests, 'Đã duyệt tất cả')}><Check size={16} />Duyệt tất cả</button>}
      </div>
      <ul className="list">
        {requests.map((s) => (
          <li key={s.id}>
            <div className="grow"><b>{s.name}</b><div className="muted small">{s.email} · xin vào {formatDateTime(s.requestedAt)}</div></div>
            <button className="btn small" disabled={busy} onClick={() => approve([s], `Đã duyệt ${s.name}`)}><Check size={16} />Duyệt</button>
            <button className="btn small quiet" disabled={busy} onClick={() => run(() => api.del(`/classes/${classId}/requests/${s.id}`), `Đã từ chối ${s.name}`)}><X size={16} />Từ chối</button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Teachers({ info }: { info: ClassDetail }) {
  const user = useUser()
  const navigate = useNavigate()
  const { busy, run } = useAction()
  const [email, setEmail] = useState('')
  const [removing, setRemoving] = useState<{ id: string; name: string }>()
  const leaving = removing?.id === user.id
  return (
    <div className="stack">
      {info.isOwner && (
        <form className="card stack" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post(`/classes/${info.id}/teachers`, { email }), 'Đã thêm giáo viên')) setEmail('') }}>
          <Field label="Thêm giáo viên bằng email" hint="Người này phải có tài khoản giáo viên. Họ duyệt học sinh, đăng bài, giao đề, xem điểm và chấm bài của lớp được như bạn.">
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} autoComplete="off" />
          </Field>
          <div><button className="btn primary" disabled={busy}>Thêm giáo viên</button></div>
        </form>
      )}
      <section className="card">
        <h2>{info.teachers!.length} giáo viên</h2>
        <ul className="list">
          {info.teachers!.map((t) => (
            <li key={t.id}>
              <div className="grow"><b>{t.name}</b><div className="muted small">{t.email}</div></div>
              {t.owner ? <span className="tag accent">Tạo lớp</span>
                : t.id === user.id ? <button className="btn small quiet" onClick={() => setRemoving(t)}>Rời lớp</button>
                : info.isOwner && <button className="icon-btn" aria-label={`Đưa ${t.name} ra khỏi lớp`} title="Đưa ra khỏi lớp" onClick={() => setRemoving(t)}><UserMinus size={17} /></button>}
            </li>
          ))}
        </ul>
      </section>
      {removing && (
        <Confirm title={leaving ? 'Rời lớp?' : `Đưa ${removing.name} ra khỏi lớp?`}
          text={`${leaving ? 'Bạn' : 'Giáo viên này'} sẽ không còn xem được lớp. Tài liệu ${leaving ? 'của bạn' : 'của họ'} thôi chia sẻ với lớp. Bài đã giao và điểm của học sinh vẫn giữ nguyên.`}
          action={leaving ? 'Rời lớp' : 'Đưa ra khỏi lớp'} busy={busy} onClose={() => setRemoving(undefined)}
          onConfirm={async () => {
            if (!(await run(() => api.del(`/classes/${info.id}/teachers/${removing.id}`), leaving ? 'Đã rời lớp' : 'Đã đưa giáo viên ra khỏi lớp'))) return
            if (leaving) navigate('/lop')
            else setRemoving(undefined)
          }} />
      )}
    </div>
  )
}

function GradebookTable({ info }: { info: ClassInfo }) {
  const query = useQuery({ queryKey: ['gradebook', info.id], queryFn: () => api.get<Gradebook>(`/classes/${info.id}/gradebook`) })
  const { busy, run } = useAction()
  const [removing, setRemoving] = useState<{ id: string; name: string }>()
  return (
    <Load query={query}>
      {({ students, requests, assignments, scores }) => {
        const waiting = <JoinRequests classId={info.id} requests={requests} />
        if (!students.length) return requests.length ? waiting : <div className="card"><Empty image={emptyClass} title="Lớp chưa có học sinh" text="Gửi mã lớp cho học sinh. Các em tạo tài khoản, nhập mã, rồi bạn duyệt ở đây."><span className="code">{info.joinCode}</span></Empty></div>
        const byKey = new Map(scores.map((s) => [`${s.studentId} ${s.assignmentId}`, s]))
        const score = (student: string, assignment: string) => byKey.get(`${student} ${assignment}`)
        const exportRows = () => downloadCsv(`Bảng điểm ${info.name}`, [
          ['Họ và tên', 'Email', ...assignments.map((a) => a.title)],
          ...students.map((s) => [s.name, s.email, ...assignments.map((a) => score(s.id, a.id)?.score ?? '')]),
        ])
        return (
          <div className="stack">
            {waiting}
            <div className="card stack">
              <div className="row between"><h2>{students.length} học sinh</h2><button className="btn small" onClick={exportRows}><Download size={16} />Xuất bảng điểm</button></div>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Họ và tên</th>{assignments.map((a) => <th key={a.id} className="right"><Link to={`/bai-giao/${a.id}`} title={a.title}>{a.title.length > 22 ? `${a.title.slice(0, 20)}…` : a.title}</Link></th>)}<th /></tr></thead>
                  <tbody>
                    {students.map((s) => (
                      <tr key={s.id}>
                        <td><b>{s.name}</b><div className="muted small">{s.email}</div></td>
                        {assignments.map((a) => <td key={a.id} className="right number">{score(s.id, a.id) ? formatNumber(score(s.id, a.id)!.score) : <span className="muted">–</span>}</td>)}
                        <td className="right"><button className="icon-btn" aria-label={`Đưa ${s.name} ra khỏi lớp`} title="Đưa ra khỏi lớp" onClick={() => setRemoving(s)}><UserMinus size={17} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {removing && (
                <Confirm title={`Đưa ${removing.name} ra khỏi lớp?`} text="Học sinh sẽ không còn thấy bài và tài liệu của lớp. Bài đã nộp vẫn được giữ lại." action="Đưa ra khỏi lớp" busy={busy} onClose={() => setRemoving(undefined)}
                  onConfirm={async () => { if (await run(() => api.del(`/classes/${info.id}/members/${removing.id}`), 'Đã đưa học sinh ra khỏi lớp')) setRemoving(undefined) }} />
              )}
            </div>
          </div>
        )
      }}
    </Load>
  )
}

function ClassMaterials({ classId }: { classId: string }) {
  const query = useQuery({ queryKey: ['materials'], queryFn: () => api.get<Material[]>('/materials') })
  return <Load query={query}>{(all) => <MaterialList items={all.filter((m) => m.classes.some((c) => c.id === classId))} />}</Load>
}

type Tab = 'bang-tin' | 'bai-tap' | 'bai-giao' | 'hoc-sinh' | 'tai-lieu' | 'giao-vien'

export function ClassPage() {
  const { id } = useParams()
  const user = useUser()
  const teaches = user.role !== 'student'
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const tab = (params.get('muc') ?? 'bang-tin') as Tab
  const query = useQuery({ queryKey: ['class', id], queryFn: () => api.get<ClassDetail>(`/classes/${id}`) })
  const { busy, run } = useAction()
  const [dialog, setDialog] = useState<'edit' | 'code' | 'leave'>()
  return (
    <Load query={query}>
      {(info) => (
        <div className="stack loose">
          <header className="row between">
            <div className="row">
              <span className="monogram" style={{ '--shift': shiftOf(info.id) } as React.CSSProperties}>{monogram(info.name)}</span>
              <div>
                <h1>{info.name}</h1>
                <p className="muted">{info.subject} · Khối {info.grade} · {info.teacher} {info.archived && <span className="tag">Đã lưu trữ</span>}</p>
              </div>
            </div>
            {teaches ? (
              <div className="row">
                <button className="btn" title="Sao chép mã lớp" onClick={() => copy(info.joinCode!, 'mã lớp')}>Mã lớp <span className="code">{info.joinCode}</span><Copy size={16} /></button>
                <button className="icon-btn" aria-label="Đổi mã lớp" title="Đổi mã lớp" onClick={() => setDialog('code')}><RefreshCw size={18} /></button>
                <button className="icon-btn" aria-label="Sửa lớp" title="Sửa lớp" onClick={() => setDialog('edit')}><Pencil size={18} /></button>
                {info.isOwner && <button className="icon-btn" disabled={busy} aria-label={info.archived ? 'Mở lại lớp' : 'Lưu trữ lớp'} title={info.archived ? 'Mở lại lớp' : 'Lưu trữ lớp'}
                  onClick={() => run(() => api.put(`/classes/${id}/archived`, { archived: !info.archived }), info.archived ? 'Đã mở lại lớp' : 'Đã lưu trữ lớp')}>
                  {info.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />}
                </button>}
              </div>
            ) : <button className="btn quiet small" onClick={() => setDialog('leave')}>Rời lớp</button>}
          </header>
          {info.description && <p className="pre">{info.description}</p>}
          <Tabs value={tab} onChange={(muc) => setParams({ muc }, { replace: true })} options={[
            { value: 'bang-tin', label: 'Bảng tin' },
            { value: 'bai-tap', label: 'Bài tập' },
            { value: 'bai-giao', label: teaches ? 'Bài giao' : 'Bài thi' },
            ...(teaches ? [{ value: 'hoc-sinh' as const, label: info.waiting ? `Học sinh và điểm (${info.waiting} chờ duyệt)` : 'Học sinh và điểm' }] : []),
            { value: 'tai-lieu', label: 'Tài liệu' },
            ...(teaches ? [{ value: 'giao-vien' as const, label: 'Giáo viên' }] : []),
          ]} />
          {tab === 'bang-tin' && <Board classId={info.id} posts={info.posts} teaches={teaches} />}
          {tab === 'bai-tap' && <HomeworkBoard classId={info.id} />}
          {tab === 'bai-giao' && <ClassAssignments classId={info.id} teaches={teaches} />}
          {tab === 'hoc-sinh' && teaches && <GradebookTable info={info} />}
          {tab === 'giao-vien' && teaches && <Teachers info={info} />}
          {tab === 'tai-lieu' && <ClassMaterials classId={info.id} />}
          {dialog === 'edit' && <ClassForm info={info} onClose={() => setDialog(undefined)} />}
          {dialog === 'code' && (
            <Confirm title="Đổi mã lớp?" text="Mã cũ sẽ hết dùng được. Học sinh đã vào lớp không bị ảnh hưởng." action="Đổi mã lớp" busy={busy} onClose={() => setDialog(undefined)}
              onConfirm={async () => { if (await run(() => api.post(`/classes/${id}/join-code`), 'Đã đổi mã lớp')) setDialog(undefined) }} />
          )}
          {dialog === 'leave' && (
            <Confirm title="Rời lớp?" text="Bạn sẽ không còn thấy bài và tài liệu của lớp. Muốn vào lại thì phải nhập mã lớp và chờ duyệt." action="Rời lớp" busy={busy} onClose={() => setDialog(undefined)}
              onConfirm={async () => { if (await run(() => api.del(`/classes/${id}/membership`), 'Đã rời lớp')) navigate('/lop') }} />
          )}
        </div>
      )}
    </Load>
  )
}
