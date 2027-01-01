// Cloudflare Turnstile, loaded only when a token is needed. Each token is single-use.
import { TURNSTILE_SITE_KEY } from './env'

type Api = {
  render(el: HTMLElement, options: Record<string, unknown>): string
  execute(id: string): void
  reset(id: string): void
}

declare global {
  interface Window {
    turnstile?: Api
    __onTurnstileLoad?: () => void
  }
}

let loading: Promise<Api> | null = null

function load(): Promise<Api> {
  loading ??= new Promise<Api>((resolve, reject) => {
    // Check for the API itself: an element with id="turnstile" would also appear as window.turnstile.
    const ready = () => typeof window.turnstile?.render === 'function'
    if (ready()) return resolve(window.turnstile!)
    window.__onTurnstileLoad = () => (ready() ? resolve(window.turnstile!) : reject(new Error('turnstile')))
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__onTurnstileLoad'
    script.async = true
    script.onerror = () => {
      loading = null
      reject(new Error('turnstile'))
    }
    document.head.append(script)
  })
  return loading
}

type Widget = { id: string; resolve?: (token: string) => void; reject?: (err: Error) => void; used: boolean }
const widgets = new WeakMap<HTMLElement, Widget>()

export async function turnstileToken(container: HTMLElement): Promise<string> {
  const api = await load()
  let widget = widgets.get(container)
  if (!widget) {
    const w: Widget = { id: '', used: false }
    w.id = api.render(container, {
      sitekey: TURNSTILE_SITE_KEY,
      execution: 'execute',
      appearance: 'interaction-only',
      callback: (token: string) => w.resolve?.(token),
      'error-callback': () => w.reject?.(new Error('turnstile')),
      'expired-callback': () => w.reject?.(new Error('turnstile')),
    })
    widgets.set(container, w)
    widget = w
  }
  const w = widget
  if (w.used) api.reset(w.id)
  w.used = true
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('turnstile')), 45_000)
    w.resolve = (token) => {
      clearTimeout(timer)
      resolve(token)
    }
    w.reject = (err) => {
      clearTimeout(timer)
      reject(err)
    }
    api.execute(w.id)
  })
}
