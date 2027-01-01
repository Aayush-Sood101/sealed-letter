import { assertEquals, assertNotEquals, assertRejects } from '@std/assert'
import { importLetterKey, openText, sealText } from '../../supabase/functions/_shared/crypto.ts'
import { fromBase64, toBase64 } from '../../supabase/functions/_shared/bytes.ts'
import { clientIp, ipHash, normalizeIp } from '../../supabase/functions/_shared/ip.ts'

const keyB64 = toBase64(crypto.getRandomValues(new Uint8Array(32)))

Deno.test('a letter round-trips through AES-GCM', async () => {
  const key = await importLetterKey(keyB64)
  const text = 'Dear stranger, नमस्ते 😀\nSecond line.'
  const sealed = await sealText(key, text)
  assertEquals(fromBase64(sealed.iv).length, 12)
  assertNotEquals(sealed.ciphertext, toBase64(new TextEncoder().encode(text)))
  assertEquals(await openText(key, sealed), text)
})

Deno.test('every seal uses a fresh nonce', async () => {
  const key = await importLetterKey(keyB64)
  const a = await sealText(key, 'same')
  const b = await sealText(key, 'same')
  assertNotEquals(a.iv, b.iv)
  assertNotEquals(a.ciphertext, b.ciphertext)
})

Deno.test('tampered ciphertext, a wrong nonce or a wrong key fail', async () => {
  const key = await importLetterKey(keyB64)
  const sealed = await sealText(key, 'hello there')
  const bytes = fromBase64(sealed.ciphertext)
  bytes[0] = bytes[0]! ^ 1
  await assertRejects(() => openText(key, { ...sealed, ciphertext: toBase64(bytes) }))
  const other = await sealText(key, 'x')
  await assertRejects(() => openText(key, { ...sealed, iv: other.iv }))
  const wrongKey = await importLetterKey(toBase64(crypto.getRandomValues(new Uint8Array(32))))
  await assertRejects(() => openText(wrongKey, sealed))
})

Deno.test('the key must be 32 bytes of base64', async () => {
  await assertRejects(() => importLetterKey(undefined), Error, 'not set')
  await assertRejects(() => importLetterKey(toBase64(new Uint8Array(16))), Error, '32 bytes')
  await assertRejects(() => importLetterKey('%%%'), Error, 'base64')
})

Deno.test('the client IP comes from Cloudflare, not from forgeable headers', () => {
  const forged = new Request('http://x', {
    headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1', 'x-real-ip': '203.0.113.9' },
  })
  assertEquals(clientIp(forged), null, 'x-forwarded-for is ignored by default')
  assertEquals(clientIp(forged, { trustForwardedFor: true }), '203.0.113.9')
  const viaCloudflare = new Request('http://x', {
    headers: { 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': '203.0.113.9' },
  })
  assertEquals(clientIp(viaCloudflare, { trustForwardedFor: true }), '198.51.100.7')
  assertEquals(clientIp(new Request('http://x')), null)
})

Deno.test('IPv6 addresses are counted by their /64, IPv4 by the address', () => {
  assertEquals(normalizeIp('2001:db8:1:2:aaaa::1'), '2001:0db8:0001:0002::/64')
  assertEquals(normalizeIp('2001:DB8:1:2:bbbb:cccc:dddd:eeee'), '2001:0db8:0001:0002::/64')
  assertEquals(normalizeIp('::ffff:203.0.113.9'), '203.0.113.9')
  assertEquals(normalizeIp('::1'), '0000:0000:0000:0000::/64')
  assertEquals(normalizeIp(' 192.168.0.1 '), '192.168.0.1')
  for (const bad of ['', 'nope', '999.1.1.1', '1.2.3', '1:2:3', '1::2::3', 'g::1', null]) {
    assertEquals(normalizeIp(bad), null, String(bad))
  }
})

Deno.test('IP hashes are stable, salted and never the IP itself', async () => {
  const salt = 'a'.repeat(64)
  const a = await ipHash('203.0.113.9', salt)
  assertEquals(a, await ipHash('203.0.113.9', salt))
  assertNotEquals(a, await ipHash('203.0.113.9', 'b'.repeat(64)))
  assertEquals(a?.length, 64)
  assertEquals(a?.includes('203'), false)
  assertEquals(await ipHash(null, salt), null)
  await assertRejects(() => ipHash('1.2.3.4', 'short'), Error, 'IP_SALT')
})
