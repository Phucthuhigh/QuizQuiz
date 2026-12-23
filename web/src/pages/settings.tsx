import { useQueryClient } from '@tanstack/react-query'
import { ImagePlus } from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { api, uploadFile, type Prefs, type User } from '../api.ts'
import { useUser } from '../session.ts'
import { useSignOut } from '../shell.tsx'
import { applyPrefs, backgrounds, defaultPrefs, themes } from '../theme.ts'
import { Choices, Field, toastError, useAction } from '../ui.tsx'
import { AgentKeys } from './agent-keys.tsx'

export function PasswordForm() {
  const user = useUser()
  const { busy, run } = useAction()
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const { current, next } = Object.fromEntries(new FormData(form))
    if (await run(() => api.put('/auth/me/password', { current, next }), 'Đã đổi mật khẩu')) form.reset()
  }
  return (
    <form className="stack" onSubmit={submit}>
      <input className="sr-only" type="email" autoComplete="username" value={user.email} readOnly tabIndex={-1} aria-hidden="true" />
      <Field label={user.mustChangePassword ? 'Mật khẩu tạm' : 'Mật khẩu hiện tại'}>
        <input className="input" name="current" type="password" autoComplete="current-password" required />
      </Field>
      <Field label="Mật khẩu mới" hint="Ít nhất 10 ký tự. Các thiết bị khác bị đăng xuất, AI đã kết nối bị ngắt.">
        <input className="input" name="next" type="password" autoComplete="new-password" required minLength={10} maxLength={128} />
      </Field>
      <div><button className="btn primary" disabled={busy}>Đổi mật khẩu</button></div>
    </form>
  )
}

function Appearance() {
  const user = useUser()
  const client = useQueryClient()
  const [prefs, setPrefs] = useState<Prefs>({ ...defaultPrefs, ...user.prefs })
  const latest = useRef(prefs)
  const saving = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(saving.current), [])

  /** Shows the change at once and saves when the person stops adjusting. */
  function change(part: Partial<Prefs>) {
    const next = { ...latest.current, ...part }
    latest.current = next
    setPrefs(next)
    applyPrefs(next)
    client.setQueryData<User | null>(['me'], (me) => me && { ...me, prefs: next })
    clearTimeout(saving.current)
    saving.current = setTimeout(() => api.put('/auth/me/prefs', next).catch(toastError), 400)
  }

  async function pickImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    try {
      change({ background: 'image', imageId: (await uploadFile(file)).id })
    } catch (error) {
      toastError(error)
    }
  }

  return (
    <section className="card stack loose">
      <div>
        <h2>Giao diện</h2>
        <p className="muted small">Đổi là thấy ngay và theo bạn trên mọi thiết bị.</p>
      </div>
      <div className="stack tight">
        <span className="legend">Màu chủ đề</span>
        <div className="swatches">
          {themes.map((t) => (
            <button key={t.name} className="swatch" aria-pressed={prefs.hue === t.hue} onClick={() => change({ hue: t.hue })}>
              <span className="hue-dot" style={{ '--dot': t.hue } as React.CSSProperties} />{t.name}
            </button>
          ))}
        </div>
        <Field label="Hoặc tự pha màu">
          <input className="hue" type="range" min={0} max={360} value={prefs.hue} onChange={(e) => change({ hue: Number(e.target.value) })} />
        </Field>
      </div>
      <Choices label="Sáng tối" value={prefs.mode} onChange={(mode) => change({ mode })}
        options={[{ value: 'light', label: 'Sáng' }, { value: 'dark', label: 'Tối' }, { value: 'auto', label: 'Theo thiết bị' }]} />
      <div className="stack tight">
        <span className="legend">Hình nền</span>
        <div className="swatches">
          {backgrounds.map((b) => (
            <button key={b.id} className="swatch" aria-pressed={prefs.background === b.id} onClick={() => change({ background: b.id })}>
              <span className={`scene ${b.id}`} />{b.name}
            </button>
          ))}
          {prefs.imageId && (
            <button className="swatch" aria-pressed={prefs.background === 'image'} onClick={() => change({ background: 'image' })}>
              <span className="scene image" />Ảnh của bạn
            </button>
          )}
        </div>
        <div>
          <label className="btn small">
            <ImagePlus size={16} />{prefs.imageId ? 'Đổi ảnh khác' : 'Tải ảnh của bạn'}
            <input className="sr-only" type="file" accept=".png,.jpg,.jpeg,.webp" onChange={pickImage} />
          </label>
        </div>
        {prefs.background === 'image' && (
          <Field label={`Làm dịu ảnh: ${prefs.veil}%`}>
            <input type="range" min={0} max={90} step={5} value={prefs.veil} onChange={(e) => change({ veil: Number(e.target.value) })} />
          </Field>
        )}
      </div>
      <div className="two">
        <Choices label="Góc khung" value={prefs.corners} onChange={(corners) => change({ corners })}
          options={[{ value: 'soft', label: 'Bo tròn' }, { value: 'crisp', label: 'Vuông vắn' }]} />
        <Choices label="Cỡ chữ" value={prefs.textSize} onChange={(textSize) => change({ textSize })}
          options={[{ value: 'normal', label: 'Vừa' }, { value: 'large', label: 'Lớn' }]} />
      </div>
      <div><button className="btn quiet small" onClick={() => change({ ...defaultPrefs, imageId: prefs.imageId })}>Về giao diện ban đầu</button></div>
    </section>
  )
}

export function SettingsPage() {
  const user = useUser()
  const signOut = useSignOut()
  const { busy, run } = useAction()
  const [name, setName] = useState(user.name)
  return (
    <div className="stack loose">
      <h1>Cài đặt</h1>
      <Appearance />
      <div className="two">
        <section className="card stack">
          <h2>Tài khoản</h2>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(() => api.patch('/auth/me', { name }), 'Đã lưu tên') }}>
            <Field label="Email"><input className="input" value={user.email} disabled /></Field>
            <Field label="Họ và tên"><input className="input" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} /></Field>
            <div className="row">
              <button className="btn primary" disabled={busy || name === user.name}>Lưu tên</button>
            </div>
          </form>
          <div className="row">
            <button className="btn quiet" disabled={busy} onClick={() => run(() => api.del('/auth/me/sessions'), 'Đã đăng xuất các thiết bị khác')}>Đăng xuất thiết bị khác</button>
            <button className="btn quiet" onClick={signOut}>Đăng xuất</button>
          </div>
        </section>
        <section className="card stack">
          <h2>Mật khẩu</h2>
          <PasswordForm />
        </section>
      </div>
      {user.role !== 'student' && <AgentKeys />}
    </div>
  )
}
