import type { Prefs } from './api.ts'
import { fileUrl } from './api.ts'

export const defaultPrefs: Prefs = { hue: 285, mode: 'light', background: 'mist', imageId: null, veil: 25, corners: 'soft', textSize: 'normal' }

export const themes = [
  { name: 'Oải hương', hue: 285 },
  { name: 'Cánh sen', hue: 355 },
  { name: 'Phượng đỏ', hue: 25 },
  { name: 'Nắng mật', hue: 70 },
  { name: 'Lá non', hue: 145 },
  { name: 'Biển sớm', hue: 235 },
]

export const backgrounds: { id: Prefs['background']; name: string }[] = [
  { id: 'mist', name: 'Sương' },
  { id: 'bubbles', name: 'Phiếu tô' },
  { id: 'desk', name: 'Bàn học' },
  { id: 'aurora', name: 'Cực quang' },
  { id: 'plain', name: 'Trơn' },
]

const KEY = 'quizquiz.prefs'

/** Last used look, so the page does not flash the default colours while the account loads. */
export function cachedPrefs(): Prefs {
  try {
    return { ...defaultPrefs, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return defaultPrefs
  }
}

const systemDark = matchMedia('(prefers-color-scheme: dark)')
let current = defaultPrefs

export function applyPrefs(prefs: Prefs) {
  current = prefs
  const root = document.documentElement
  const dark = prefs.mode === 'dark' || (prefs.mode === 'auto' && systemDark.matches)
  root.dataset.mode = dark ? 'dark' : 'light'
  root.dataset.background = prefs.background === 'image' && !prefs.imageId ? 'mist' : prefs.background
  root.dataset.corners = prefs.corners
  root.dataset.text = prefs.textSize
  root.style.setProperty('--h', String(prefs.hue))
  root.style.setProperty('--veil', `${prefs.veil}%`)
  root.style.setProperty('--wallpaper', prefs.imageId ? `url("${fileUrl(prefs.imageId)}")` : 'none')
  localStorage.setItem(KEY, JSON.stringify(prefs))
}
systemDark.addEventListener('change', () => applyPrefs(current))
