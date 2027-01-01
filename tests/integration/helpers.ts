// Helpers for tests that run against the local Supabase stack (see .github/workflows/ci.yml).
import postgres from 'npm:postgres@3.4.12'
import { createClient } from 'npm:@supabase/supabase-js@2.121.0'
import { importLetterKey, sealText } from '../../supabase/functions/_shared/crypto.ts'
import { wordCount } from '../../supabase/functions/_shared/validate.ts'

export const API = Deno.env.get('SUPABASE_URL')!
export const PUBLISHABLE = Deno.env.get('SUPABASE_PUBLISHABLE_KEY')!
export const CAPTCHA = Deno.env.get('TURNSTILE_TEST_TOKEN')!

export const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { max: 4, onnotice: () => {} })

// Database connections stay open across tests, so the per-test leak checks are off here.
export function itest(name: string, fn: () => Promise<void>) {
  Deno.test({ name, fn, sanitizeOps: false, sanitizeResources: false })
}

export function closeAll() {
  itest('close database connections', async () => {
    await sql.end({ timeout: 5 })
  })
}

export async function resetChain() {
  await sql`
    truncate public.chain_links, private.letters, private.reports, private.admin_reads,
             private.blocklist, private.attempts, private.admins, private.chain_state
    restart identity cascade`
  await sql`insert into private.chain_state default values`
  await sql`
    update private.settings
       set paused = false, max_per_writer_per_day = 1, max_per_ip_per_day = 3,
           max_attempts_per_ip_per_hour = 10`
}

let lastIp = 0
// Each test visitor gets its own network (the local stack trusts X-Forwarded-For in CI only).
export function nextIp(): string {
  lastIp += 1
  return `198.51.100.${lastIp}`
}

export type Visitor = { token: string; userId: string; ip: string }

export async function visitor(ip = nextIp()): Promise<Visitor> {
  const client = createClient(API, PUBLISHABLE, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { data, error } = await client.auth.signInAnonymously({
    options: { captchaToken: CAPTCHA },
  })
  if (error || !data.session || !data.user) {
    throw new Error(`anonymous sign-in failed: ${error?.message}`)
  }
  return { token: data.session.access_token, userId: data.user.id, ip }
}

export type Call = { status: number; body: Record<string, unknown> }

export async function call(
  fn: string,
  opts: { method?: string; who?: Visitor; token?: string; ip?: string; body?: unknown } = {},
): Promise<Call> {
  const headers: Record<string, string> = { apikey: PUBLISHABLE }
  const token = opts.token ?? opts.who?.token
  const ip = opts.ip ?? opts.who?.ip
  if (token) headers.Authorization = `Bearer ${token}`
  if (ip) headers['X-Forwarded-For'] = ip
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${API}/functions/v1/${fn}`, {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  const text = await res.text()
  let body: Record<string, unknown> = {}
  try {
    body = JSON.parse(text)
  } catch {
    body = { raw: text }
  }
  return { status: res.status, body }
}

export function write(who: Visitor, text: string, captcha = CAPTCHA): Promise<Call> {
  return call('letter', { who, body: { text, turnstileToken: captcha } })
}

export function letterText(label: string): string {
  return `Dear stranger, this is the ${label} letter in the test chain. ` +
    'I hope it finds you well, and that whatever you are carrying today feels a little lighter.'
}

export async function seedGenesis(text: string): Promise<void> {
  const key = await importLetterKey(Deno.env.get('LETTER_KEY'))
  const sealed = await sealText(key, text)
  await sql`
    select public.seed_genesis(null, ${sealed.ciphertext}, ${sealed.iv}, ${wordCount(text)},
                               '{"verdict":"pass","screener":"test"}'::jsonb)`
}

export async function chainLength(): Promise<number> {
  const [row] = await sql`select count(*)::int as n from public.chain_links`
  return row!.n as number
}
