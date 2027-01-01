// The chain hash, exactly as private.link_hash computes it in Postgres:
//   hash = sha256_hex(prev_hash ":" seq ":" sealed_at ":" content_digest)
// where sealed_at is an ISO-8601 UTC timestamp with milliseconds (the database stores it to the
// millisecond). This file has no imports so the web page can use it too.

export const GENESIS_PREV = '0'.repeat(64)

export type Link = {
  seq: number
  sealed_at: string
  content_digest: string
  prev_hash: string
  hash: string
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export function formatSealedAt(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error(`bad timestamp: ${String(value)}`)
  return date.toISOString()
}

export function linkHash(
  prevHash: string,
  seq: number,
  sealedAt: string | Date,
  contentDigest: string,
): Promise<string> {
  return sha256Hex(`${prevHash}:${seq}:${formatSealedAt(sealedAt)}:${contentDigest}`)
}

export function contentDigest(iv: string, ciphertext: string): Promise<string> {
  return sha256Hex(`${iv}.${ciphertext}`)
}

export type ChainCheck =
  | { ok: true; length: number; head: string | null }
  | { ok: false; length: number; brokenAt: number; why: 'hash' | 'link' | 'gap' }

// Checks every hash and every link, oldest first.
export async function verifyChain(links: Link[]): Promise<ChainCheck> {
  const sorted = [...links].sort((a, b) => a.seq - b.seq)
  let prev = GENESIS_PREV
  for (let i = 0; i < sorted.length; i++) {
    const link = sorted[i]!
    if (link.seq !== i + 1) {
      return { ok: false, length: sorted.length, brokenAt: link.seq, why: 'gap' }
    }
    if (link.prev_hash !== prev) {
      return { ok: false, length: sorted.length, brokenAt: link.seq, why: 'link' }
    }
    const expected = await linkHash(link.prev_hash, link.seq, link.sealed_at, link.content_digest)
    if (expected !== link.hash) {
      return { ok: false, length: sorted.length, brokenAt: link.seq, why: 'hash' }
    }
    prev = link.hash
  }
  return { ok: true, length: sorted.length, head: sorted.at(-1)?.hash ?? null }
}
