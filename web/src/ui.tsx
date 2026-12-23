import { useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'

/** One line of text; hovering shows all of it, but only when it does not fit. */
export function Cut({ text, className = '', children = text }: { text: string; className?: string; children?: ReactNode }) {
  return (
    <div className={`ellipsis ${className}`} onMouseEnter={({ currentTarget: el }) => { el.title = el.scrollWidth > el.clientWidth ? text : '' }}>{children}</div>
  )
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">
      <path d="M34 6.08A26 26 0 1 0 57.92 30" fill="none" stroke="currentColor" strokeWidth="8" strokeLinecap="round" />
      <path d="M20.686 43.314A16 16 0 0 0 43.314 20.686Z" />
      <path d="M54 2L62 10L36 36L24 40L28 28Z" />
    </svg>
  )
}

type Toast = { id: number; text: string; bad: boolean }
let toasts: Toast[] = []
const listeners = new Set<() => void>()
const emit = (next: Toast[]) => {
  toasts = next
  listeners.forEach((l) => l())
}
export function toast(text: string, bad = false) {
  const item = { id: Date.now() + Math.random(), text, bad }
  emit([...toasts, item])
  setTimeout(() => emit(toasts.filter((t) => t !== item)), bad ? 6000 : 3000)
}
export const toastError = (error: unknown) => toast(error instanceof Error ? error.message : 'Có lỗi xảy ra', true)

export function Toasts() {
  const items = useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => toasts)
  return (
    <div className="toasts" role="status">
      {items.map((t) => <div key={t.id} className={`toast ${t.bad ? 'bad' : ''}`}>{t.text}</div>)}
    </div>
  )
}

/** Runs a server action once at a time, reports the outcome and refreshes what is on screen. */
export function useAction() {
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  async function run(action: () => Promise<unknown>, success?: string): Promise<boolean> {
    if (busy) return false
    setBusy(true)
    try {
      await action()
      await client.invalidateQueries()
      if (success) toast(success)
      return true
    } catch (error) {
      toastError(error)
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, run }
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => ref.current!.showModal(), [])
  return (
    <dialog ref={ref} aria-label={title} onClose={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-head">
        <h2>{title}</h2>
        <button className="icon-btn" aria-label="Đóng" onClick={onClose}><X size={20} /></button>
      </div>
      {children}
    </dialog>
  )
}

export function Confirm(props: { title: string; text: string; action: string; busy: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Dialog title={props.title} onClose={props.onClose}>
      <p>{props.text}</p>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: '1.5rem' }}>
        <button className="btn quiet" onClick={props.onClose}>Giữ lại</button>
        <button className="btn danger" disabled={props.busy} onClick={props.onConfirm}>{props.action}</button>
      </div>
    </Dialog>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <span className="muted small">{hint}</span>}
    </label>
  )
}

export function Choices<T extends string>(props: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <fieldset className="choices" aria-label={props.label}>
      <legend className="legend">{props.label}</legend>
      {props.options.map((o) => (
        <label key={o.value} className="choice">
          <input type="radio" checked={o.value === props.value} onChange={() => props.onChange(o.value)} />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  )
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  )
}

export function Empty({ image, title, text, children }: { image: string; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <img src={image} alt="" />
      <h2>{title}</h2>
      <p>{text}</p>
      {children}
    </div>
  )
}

/** Loading and error states of a query, or its content. */
export function Load<T>({ query, children }: { query: { data: T | undefined; error: Error | null; refetch: () => unknown }; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return children(query.data)
  if (!query.error) return <p className="muted" role="status">Đang tải…</p>
  return (
    <div className="notice bad row between">
      <span>{query.error.message}</span>
      <button className="btn small quiet" onClick={() => query.refetch()}>Thử lại</button>
    </div>
  )
}

export function Pager({ page, total, pageSize, onChange }: { page: number; total: number; pageSize: number; onChange: (page: number) => void }) {
  const pages = Math.ceil(total / pageSize)
  if (pages < 2) return null
  return (
    <div className="row between">
      <button className="btn small quiet" disabled={page === 1} onClick={() => onChange(page - 1)}>Trang trước</button>
      <span className="muted small">Trang {page}/{pages}</span>
      <button className="btn small quiet" disabled={page === pages} onClick={() => onChange(page + 1)}>Trang sau</button>
    </div>
  )
}

export async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast(`Đã sao chép ${what}`)
  } catch {
    toast('Trình duyệt không cho sao chép, hãy chọn và chép bằng tay', true)
  }
}
