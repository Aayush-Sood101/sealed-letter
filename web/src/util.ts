export function $<T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(selector)
  if (!el) throw new Error(`missing element ${selector}`)
  return el
}

export function charCount(text: string): number {
  return [...text.trim()].length
}

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
export const shortDate = (iso: string | null | undefined) => (iso ? dateFormat.format(new Date(iso)) : '')

export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return ''
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// A wax colour for a link, taken from its hash.
export function sealColor(hash: string): string {
  const n = parseInt(hash.slice(0, 6), 16) || 0
  const hue = n % 360
  const sat = 45 + ((n >> 9) % 20)
  const light = 34 + ((n >> 14) % 10)
  return `hsl(${hue} ${sat}% ${light}%)`
}
