import { useQuery } from '@tanstack/react-query'
import { Download, ExternalLink, FileText, Image, Link2, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api, fileUrl, MAX_UPLOAD_MB, uploadFile, type ClassInfo, type Material } from '../api.ts'
import emptyMaterial from '../assets/empty-material.webp'
import { formatDay, formatSize } from '../format.ts'
import { useUser } from '../session.ts'
import { Choices, Confirm, Dialog, Empty, Field, Load, useAction } from '../ui.tsx'

export function ClassPicker({ classes, value, onChange }: { classes: ClassInfo[]; value: string[]; onChange: (ids: string[]) => void }) {
  if (!classes.length) return <p className="muted small">Bạn chưa có lớp nào đang hoạt động.</p>
  return (
    <div className="stack tight">
      {classes.map((c) => (
        <label key={c.id} className="check">
          <input type="checkbox" checked={value.includes(c.id)} onChange={(e) => onChange(e.target.checked ? [...value, c.id] : value.filter((id) => id !== c.id))} />
          <span>{c.name} <span className="muted small">{c.students} học sinh</span></span>
        </label>
      ))}
    </div>
  )
}

function MaterialForm({ item, onClose }: { item?: Material; onClose: () => void }) {
  const { busy, run } = useAction()
  const classes = useQuery({ queryKey: ['classes'], queryFn: () => api.get<ClassInfo[]>('/classes') })
  const [classIds, setClassIds] = useState(item?.classes.map((c) => c.id) ?? [])
  const [source, setSource] = useState<'file' | 'link'>('file')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const details = { title: data.get('title'), description: data.get('description'), topic: data.get('topic'), classIds }
    const ok = await run(async () => {
      if (item) return api.put(`/materials/${item.id}`, details)
      const fileId = source === 'file' ? (await uploadFile(data.get('file') as File)).id : null
      return api.post('/materials', { ...details, fileId, url: source === 'link' ? data.get('url') : null })
    }, item ? 'Đã lưu tài liệu' : 'Đã thêm tài liệu')
    if (ok) onClose()
  }
  return (
    <Dialog title={item ? 'Sửa tài liệu' : 'Thêm tài liệu'} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {!item && (
          <>
            <Choices label="Nguồn" value={source} onChange={setSource} options={[{ value: 'file', label: 'Tệp từ máy' }, { value: 'link', label: 'Đường dẫn' }]} />
            {source === 'file'
              ? <Field label="Tệp" hint={`PDF, Word, Excel, PowerPoint hoặc ảnh, tối đa ${MAX_UPLOAD_MB} MB.`}><input className="input" name="file" type="file" required accept=".pdf,.docx,.xlsx,.pptx,.png,.jpg,.jpeg,.webp" /></Field>
              : <Field label="Đường dẫn"><input className="input" name="url" type="url" required placeholder="https://" maxLength={2000} /></Field>}
          </>
        )}
        <Field label="Tên tài liệu"><input className="input" name="title" defaultValue={item?.title} required maxLength={200} /></Field>
        <Field label="Chủ đề" hint="Tài liệu cùng chủ đề được xếp chung một nhóm."><input className="input" name="topic" defaultValue={item?.topic} maxLength={60} placeholder="Khảo sát hàm số" /></Field>
        <Field label="Ghi chú"><textarea className="input" name="description" defaultValue={item?.description} maxLength={1000} /></Field>
        <div className="stack tight">
          <span className="legend">Chia sẻ với lớp</span>
          <Load query={classes}>{(all) => <ClassPicker classes={all.filter((c) => !c.archived || classIds.includes(c.id))} value={classIds} onChange={setClassIds} />}</Load>
          {!classIds.length && <p className="muted small">Chưa chọn lớp thì chỉ mình bạn thấy.</p>}
        </div>
        <div><button className="btn primary" disabled={busy}>{busy ? 'Đang lưu…' : item ? 'Lưu tài liệu' : 'Thêm tài liệu'}</button></div>
      </form>
    </Dialog>
  )
}

export function MaterialList({ items }: { items: Material[] }) {
  const teaches = useUser().role !== 'student'
  const { busy, run } = useAction()
  const [editing, setEditing] = useState<Material>()
  const [removing, setRemoving] = useState<Material>()
  if (!items.length) return <div className="card"><Empty image={emptyMaterial} title="Chưa có tài liệu nào" text={teaches ? 'Thêm bài giảng, đề cương hay đường dẫn rồi chia sẻ với lớp.' : 'Tài liệu giáo viên chia sẻ sẽ hiện ở đây.'} /></div>
  const topics = Map.groupBy(items, (m) => m.topic || 'Tài liệu chung')
  return (
    <div className="stack loose">
      {[...topics].map(([topic, group]) => (
        <section key={topic} className="card">
          <h2>{topic}</h2>
          <ul className="list">
            {group.map((m) => {
              const Icon = m.url ? Link2 : m.mime!.startsWith('image/') ? Image : FileText
              return (
                <li key={m.id}>
                  <Icon size={22} aria-hidden="true" />
                  <div className="grow">
                    <a className="title" href={m.url ?? fileUrl(m.fileId!)} target="_blank" rel="noopener noreferrer">{m.title}</a>
                    {m.description && <p className="small pre">{m.description}</p>}
                    <div className="muted small">{m.url ? new URL(m.url).host : formatSize(m.size!)} · {formatDay(m.createdAt)}{teaches && !m.canEdit && ` · ${m.owner}`} · {m.classes.length ? m.classes.map((c) => c.name).join(', ') : 'Chưa chia sẻ'}</div>
                  </div>
                  {m.url ? <ExternalLink size={17} aria-hidden="true" /> : <a className="icon-btn" href={fileUrl(m.fileId!)} download={m.fileName!} aria-label={`Tải ${m.title}`} title="Tải về"><Download size={17} /></a>}
                  {teaches && m.canEdit && (
                    <>
                      <button className="icon-btn" aria-label={`Sửa ${m.title}`} title="Sửa" onClick={() => setEditing(m)}><Pencil size={17} /></button>
                      <button className="icon-btn" aria-label={`Xoá ${m.title}`} title="Xoá" onClick={() => setRemoving(m)}><Trash2 size={17} /></button>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      {editing && <MaterialForm item={editing} onClose={() => setEditing(undefined)} />}
      {removing && (
        <Confirm title="Xoá tài liệu?" text={`“${removing.title}” sẽ biến mất khỏi mọi lớp đang dùng.`} action="Xoá tài liệu" busy={busy} onClose={() => setRemoving(undefined)}
          onConfirm={async () => { if (await run(() => api.del(`/materials/${removing.id}`), 'Đã xoá tài liệu')) setRemoving(undefined) }} />
      )}
    </div>
  )
}

export function MaterialsPage() {
  const teaches = useUser().role !== 'student'
  const query = useQuery({ queryKey: ['materials'], queryFn: () => api.get<Material[]>('/materials') })
  const [adding, setAdding] = useState(false)
  const [search, setSearch] = useState('')
  return (
    <div className="stack loose">
      <div className="row between">
        <h1>Tài liệu</h1>
        {teaches && <button className="btn primary" onClick={() => setAdding(true)}><Plus size={18} />Thêm tài liệu</button>}
      </div>
      <Load query={query}>
        {(all) => {
          const items = all.filter((m) => `${m.title} ${m.topic} ${m.description}`.toLowerCase().includes(search.toLowerCase()))
          return (
            <>
              {all.length > 0 && <div className="search"><Search size={17} /><input className="input" type="search" aria-label="Tìm tài liệu" placeholder="Tìm tài liệu" value={search} onChange={(e) => setSearch(e.target.value)} /></div>}
              {all.length > 0 && !items.length ? <p className="muted">Không có tài liệu nào khớp “{search}”.</p> : <MaterialList items={items} />}
            </>
          )
        }}
      </Load>
      {adding && <MaterialForm onClose={() => setAdding(false)} />}
    </div>
  )
}
