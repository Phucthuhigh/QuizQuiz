import type { StudentAssignment } from './api.ts'
import { formatDateTime } from './format.ts'

type Window = { opensAt: string | null; closesAt: string | null }

export function windowState({ opensAt, closesAt }: Window): 'early' | 'open' | 'closed' {
  const now = Date.now()
  if (opensAt && new Date(opensAt).getTime() > now) return 'early'
  if (closesAt && new Date(closesAt).getTime() <= now) return 'closed'
  return 'open'
}

export function windowText(a: Window): string {
  const state = windowState(a)
  if (state === 'early') return `Mở lúc ${formatDateTime(a.opensAt!)}`
  if (state === 'closed') return `Đã đóng ${formatDateTime(a.closesAt!)}`
  return a.closesAt ? `Hạn ${formatDateTime(a.closesAt)}` : 'Không giới hạn ngày'
}

export const canStart = (a: StudentAssignment) => windowState(a) === 'open' && (!a.maxAttempts || a.attemptsUsed < a.maxAttempts)
/** Still something for the student to do: writing now, or open and never handed in. */
export const isWaiting = (a: StudentAssignment) => a.openAttemptId !== null || (a.attemptsUsed === 0 && windowState(a) !== 'closed')
