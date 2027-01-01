// Server-side check of a Cloudflare Turnstile token. Tokens are single-use.

export async function verifyTurnstile(
  token: unknown,
  secret: string | undefined,
  remoteIp: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!secret) throw new Error('TURNSTILE_SECRET is not set')
  if (typeof token !== 'string' || token.length < 10 || token.length > 4096) return false
  const form = new FormData()
  form.set('secret', secret)
  form.set('response', token)
  if (remoteIp && !remoteIp.includes('/')) form.set('remoteip', remoteIp)
  try {
    const res = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) return false
    const body = await res.json() as { success?: boolean }
    return body.success === true
  } catch {
    return false
  }
}
