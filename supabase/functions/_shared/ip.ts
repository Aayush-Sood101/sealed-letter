// The writer's IP is never stored. Only an HMAC of it is, keyed with IP_SALT, so rate limits and
// bans work without keeping addresses.
import { toHex } from './bytes.ts'

export function clientIp(req: Request): string | null {
  const forwarded = req.headers.get('x-forwarded-for')
  const first = forwarded?.split(',')[0]?.trim()
  const ip = first || req.headers.get('cf-connecting-ip')?.trim() ||
    req.headers.get('x-real-ip')?.trim()
  return ip ? ip.toLowerCase() : null
}

export async function ipHash(ip: string | null, salt: string | undefined): Promise<string | null> {
  if (!ip) return null
  if (!salt || salt.length < 32) throw new Error('IP_SALT must be at least 32 characters')
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(salt),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return toHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(ip)))
}
