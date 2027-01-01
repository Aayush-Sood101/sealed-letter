// Function configuration, read once per isolate.
import { importLetterKey } from './crypto.ts'
import { type Screener, screenerFromEnv } from './screen.ts'

let key: Promise<CryptoKey> | null = null
let screener: Screener | null = null

export function letterKey(): Promise<CryptoKey> {
  key ??= importLetterKey(Deno.env.get('LETTER_KEY'))
  return key
}

export function getScreener(): Screener {
  screener ??= screenerFromEnv(Deno.env)
  return screener
}

export const ipSalt = () => Deno.env.get('IP_SALT')
export const turnstileSecret = () => Deno.env.get('TURNSTILE_SECRET')
// Only for local development and CI. Never set this in production (see _shared/ip.ts).
export const trustForwardedFor = () => Deno.env.get('TRUST_FORWARDED_FOR') === 'true'
