import { assertEquals } from '@std/assert'
import {
  contentDigest,
  formatSealedAt,
  GENESIS_PREV,
  type Link,
  linkHash,
  verifyChain,
} from '../../supabase/functions/_shared/chain.ts'

Deno.test('timestamps are formatted to the millisecond in UTC', () => {
  assertEquals(formatSealedAt('2027-01-01T14:30:00.123+05:30'), '2027-01-01T09:00:00.123Z')
  assertEquals(formatSealedAt('2027-01-01T09:00:00+00:00'), '2027-01-01T09:00:00.000Z')
})

// Fixtures computed independently with `shasum -a 256`. The integration tests check the same
// formula against hashes Postgres wrote (tests/integration/letter.test.ts).
const DIGEST = '60c4365bd8868625d3b9a0b97cda98b9918fad5f90be82269534910ba6428e01'
const GENESIS_HASH = '9f0af62dc81e2ef19e78d747e39316c26b22ee622be811c82b5af68297dea053'

Deno.test('content digest covers nonce and ciphertext', async () => {
  assertEquals(await contentDigest('aXYwMQ==', 'Y3QwMQ=='), DIGEST)
})

Deno.test('link hash matches the documented formula', async () => {
  assertEquals(
    await linkHash(GENESIS_PREV, 1, '2027-01-01T09:00:00.123+00:00', DIGEST),
    GENESIS_HASH,
  )
})

async function buildChain(n: number): Promise<Link[]> {
  const links: Link[] = []
  let prev = GENESIS_PREV
  for (let seq = 1; seq <= n; seq++) {
    const sealed_at = new Date(Date.UTC(2027, 0, seq, 9, 0, 0, seq)).toISOString()
    const content_digest = await contentDigest(`iv${seq}`, `ct${seq}`)
    const hash = await linkHash(prev, seq, sealed_at, content_digest)
    links.push({ seq, sealed_at, content_digest, prev_hash: prev, hash })
    prev = hash
  }
  return links
}

Deno.test('a well-formed chain verifies, in any order', async () => {
  const links = await buildChain(5)
  assertEquals(await verifyChain(links.toReversed()), {
    ok: true,
    length: 5,
    head: links[4]!.hash,
  })
  assertEquals(await verifyChain([]), { ok: true, length: 0, head: null })
})

Deno.test('a changed timestamp, digest, link or gap is caught', async () => {
  const links = await buildChain(4)
  const edited = links.map((l) => ({ ...l }))
  edited[2]!.sealed_at = new Date(Date.parse(edited[2]!.sealed_at) + 1).toISOString()
  assertEquals(await verifyChain(edited), { ok: false, length: 4, brokenAt: 3, why: 'hash' })

  const relinked = links.map((l) => ({ ...l }))
  relinked[1]!.prev_hash = GENESIS_PREV
  assertEquals(await verifyChain(relinked), { ok: false, length: 4, brokenAt: 2, why: 'link' })

  assertEquals(await verifyChain([links[0]!, links[2]!]), {
    ok: false,
    length: 2,
    brokenAt: 3,
    why: 'gap',
  })
})
