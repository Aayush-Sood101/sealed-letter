// AES-256-GCM encryption of letter text. The key lives only in the edge functions' secrets
// (LETTER_KEY); the database stores ciphertext and a random 12-byte nonce.
import { fromBase64, toBase64 } from './bytes.ts'

export type Sealed = { ciphertext: string; iv: string }

export async function importLetterKey(base64Key: string | undefined): Promise<CryptoKey> {
  if (!base64Key) throw new Error('LETTER_KEY is not set')
  let raw: Uint8Array<ArrayBuffer>
  try {
    raw = fromBase64(base64Key.trim())
  } catch {
    throw new Error('LETTER_KEY is not valid base64')
  }
  if (raw.length !== 32) throw new Error('LETTER_KEY must be 32 bytes')
  return await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ])
}

export async function sealText(key: CryptoKey, text: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = new TextEncoder().encode(text)
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data))
  return { ciphertext: toBase64(ciphertext), iv: toBase64(iv) }
}

export async function openText(key: CryptoKey, sealed: Sealed): Promise<string> {
  const iv = fromBase64(sealed.iv)
  if (iv.length !== 12) throw new Error('bad nonce')
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    fromBase64(sealed.ciphertext),
  )
  return new TextDecoder().decode(plain)
}
