import { SUPABASE_KEY, SUPABASE_URL } from './env'
import { supabase } from './supabase'

export type Mine = {
  seq: number
  role: 'wrote' | 'received'
  status: 'sealed' | 'opened' | 'withdrawn'
  sealedAt: string
  openedAt: string | null
  reportable: boolean
}

export type Config = {
  notice: string[]
  screener: string
  minChars: number
  maxChars: number
  paused: boolean
  readsByOwner: number
  chainLength: number
  head: { seq: number; sealedAt: string; hash: string } | null
  lastOpenedAt: string | null
  mine: Mine[] | null
}

export type Sent = {
  received: { seq: number; sealedAt: string; text: string | null; withdrawn: boolean }
  yours: { seq: number }
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

async function call<T>(name: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
  const { data } = await supabase.auth.getSession()
  const headers: Record<string, string> = { apikey: SUPABASE_KEY }
  if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let res: Response
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'offline', "Couldn't reach the desk. Check your connection and try again.")
  }
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    throw new ApiError(
      res.status,
      String(payload.error ?? 'internal'),
      String(payload.message ?? 'Something went wrong. Please try again.'),
      payload,
    )
  }
  return payload as T
}

export const getConfig = () => call<Config>('letter', 'GET')
export const sendLetter = (text: string, turnstileToken: string) =>
  call<Sent>('letter', 'POST', { text, turnstileToken })
export const reportLetter = (seq: number, reason: string) =>
  call<{ ok: true }>('report', 'POST', { seq, reason })
export const owner = <T>(action: string, extra: Record<string, unknown> = {}) =>
  call<T>('admin', 'POST', { action, ...extra })
