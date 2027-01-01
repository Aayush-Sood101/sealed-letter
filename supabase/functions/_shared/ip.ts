// The writer's IP is never stored. Only an HMAC of it is, keyed with IP_SALT, so rate limits and
// bans work without keeping addresses.
//
// On hosted Supabase, requests pass through Cloudflare, which sets `cf-connecting-ip` from the real
// connection and overwrites any value the caller sends. `x-forwarded-for` keeps whatever the caller
// put first, so it is trusted only when TRUST_FORWARDED_FOR=true (local development and CI, where
// tests use it to act as different networks).
import { toHex } from './bytes.ts'

const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/

function expandIpv6(ip: string): string[] | null {
  if (!/^[0-9a-f:.]+$/i.test(ip) || ip.split('::').length > 2) return null
  let text = ip.toLowerCase()
  // IPv4 tail, e.g. ::ffff:1.2.3.4
  const v4 = text.match(/(\d+\.\d+\.\d+\.\d+)$/)
  if (v4) {
    if (!IPV4.test(v4[1]!)) return null
    const [a, b, c, d] = v4[1]!.split('.').map(Number) as [number, number, number, number]
    text = text.slice(0, -v4[1]!.length) +
      `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const [head, tail] = text.split('::') as [string, string | undefined]
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const missing = 8 - left.length - right.length
  if (tail === undefined ? missing !== 0 : missing < 1) return null
  const groups = [...left, ...Array(tail === undefined ? 0 : missing).fill('0'), ...right]
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null
  return groups.map((g) => g.padStart(4, '0'))
}

// Returns a normalised key for rate limiting: the IPv4 address, or the /64 prefix of an IPv6
// address (one household or phone usually controls a whole /64). Null if there is no usable IP.
export function normalizeIp(raw: string | null | undefined): string | null {
  const ip = raw?.trim()
  if (!ip) return null
  if (IPV4.test(ip)) return ip
  const groups = expandIpv6(ip)
  if (!groups) return null
  if (groups.slice(0, 6).join(':') === '0000:0000:0000:0000:0000:ffff') {
    const n = parseInt(groups[6]! + groups[7]!, 16)
    return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')
  }
  return `${groups.slice(0, 4).join(':')}::/64`
}

export function clientIp(req: Request, opts: { trustForwardedFor?: boolean } = {}): string | null {
  const fromCloudflare = normalizeIp(req.headers.get('cf-connecting-ip'))
  if (fromCloudflare) return fromCloudflare
  if (!opts.trustForwardedFor) return null
  return normalizeIp(req.headers.get('x-forwarded-for')?.split(',')[0])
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
