const dateTime = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })
const day = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })
const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })

export const formatDateTime = (iso: string) => dateTime.format(new Date(iso))
export const formatDay = (iso: string) => day.format(new Date(iso))
export const formatNumber = (n: number) => number.format(n)

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${number.format(Math.max(1, Math.round(bytes / 1024)))} KB`
  if (bytes < 1024 ** 3) return `${number.format(Math.round(bytes / 1024 ** 2))} MB`
  return `${number.format(bytes / 1024 ** 3)} GB`
}

export function formatClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const parts = [Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0'))
  return s >= 3600 ? `${Math.floor(s / 3600)}:${parts.join(':')}` : parts.join(':')
}

/** Value for <input type="datetime-local">, in the user's own time zone. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
export const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : null)

export function downloadCsv(name: string, rows: (string | number)[][]) {
  const cell = (value: string | number) => {
    // A leading = + - @ would run as a formula when the file is opened in Excel.
    const text = typeof value === 'number' ? String(value).replace('.', ',') : /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
    return `"${text.replaceAll('"', '""')}"`
  }
  const csv = '\uFEFF' + rows.map((row) => row.map(cell).join(';')).join('\r\n')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  link.download = `${name.replace(/[\\/:*?"<>|]/g, ' ')}.csv`
  link.click()
  URL.revokeObjectURL(link.href)
}

/** Short label for a class tile: its code if the name has one ("Lớp 12A1" → "12A1"), otherwise initials ("Toán Gia sư" → "TG"). */
export function monogram(name: string): string {
  const words = name.normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const code = words.find((w) => /\d/.test(w) && w.length <= 4)
  return (code ?? words.slice(0, 2).map((w) => [...w][0]).join('')).toUpperCase()
}
