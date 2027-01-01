// End to end: the letter function against the local stack. Tests run in order and share state.
import { assert, assertEquals, assertNotEquals } from '@std/assert'
import {
  API,
  call,
  chainLength,
  itest,
  letterText,
  nextIp,
  PUBLISHABLE,
  resetChain,
  seedGenesis,
  sql,
  type Visitor,
  visitor,
  write,
} from './helpers.ts'
import { type Link, linkHash, verifyChain } from '../../supabase/functions/_shared/chain.ts'
import { importLetterKey, openText } from '../../supabase/functions/_shared/crypto.ts'

const GENESIS = letterText('very first')
let a: Visitor
let b: Visitor
let c: Visitor

itest('setup: an empty chain', async () => {
  await resetChain()
  assertEquals(await chainLength(), 0)
})

itest('GET shows the public config and the test-mode notice', async () => {
  const res = await call('letter')
  assertEquals(res.status, 200)
  assertEquals(res.body.chainLength, 0)
  assertEquals(res.body.head, null)
  assertEquals(res.body.minChars, 80)
  assertEquals(res.body.maxChars, 1200)
  assertEquals(res.body.readsByOwner, 0)
  assertEquals(res.body.mine, null)
  assert((res.body.notice as string[]).join(' ').includes('Test mode'))
})

itest('writing needs a session', async () => {
  const res = await call('letter', { body: { text: letterText('anonymous'), turnstileToken: 'x' } })
  assertEquals(res.status, 401)
  assertEquals(res.body.error, 'sign_in_required')
})

itest('short letters and personal details are sent back before anything else', async () => {
  a = await visitor()
  const short = await write(a, 'Too short.')
  assertEquals(short.status, 422)
  assertEquals(short.body.error, 'too_short')
  const phone = await write(a, `${letterText('phone')} Call me on 98765 43210.`)
  assertEquals(phone.status, 422)
  assertEquals(phone.body.error, 'revise')
  assertEquals(phone.body.rule, 'phone')
})

// Cloudflare's always-pass test secret accepts any token, so a rejected token is covered by
// tests/unit/turnstile.test.ts; here the token is simply missing.
itest('a missing captcha is refused', async () => {
  const res = await write(a, letterText('captcha'), '')
  assertEquals(res.status, 403)
  assertEquals(res.body.error, 'captcha_failed')
})

itest('nothing can be passed before letter #1', async () => {
  const res = await write(a, letterText('early'))
  assertEquals(res.status, 409)
  assertEquals(res.body.error, 'chain_empty')
})

itest('A writes and receives letter #1', async () => {
  await seedGenesis(GENESIS)
  const res = await write(a, letterText('second'))
  assertEquals(res.status, 200, JSON.stringify(res.body))
  assertEquals(res.body.received, {
    seq: 1,
    sealedAt: (res.body.received as { sealedAt: string }).sealedAt,
    text: GENESIS,
    withdrawn: false,
  })
  assertEquals(res.body.yours, { seq: 2 })
})

itest('the database holds only ciphertext and a verdict', async () => {
  const [row] =
    await sql`select ciphertext, iv, screening, writer_id from private.letters where seq = 2`
  assert(!String(row!.ciphertext).includes('test chain'))
  assertEquals(row!.writer_id, a.userId)
  assertEquals(Object.keys(row!.screening).sort(), ['at', 'screener', 'verdict'])
  const key = await importLetterKey(Deno.env.get('LETTER_KEY'))
  assertEquals(
    await openText(key, { ciphertext: row!.ciphertext, iv: row!.iv }),
    letterText('second'),
  )
})

itest('the page can read and verify the chain; Postgres and TypeScript hash alike', async () => {
  const res = await fetch(`${API}/rest/v1/chain_links?select=*&order=seq`, {
    headers: { apikey: PUBLISHABLE },
  })
  assertEquals(res.status, 200)
  const links = await res.json() as Link[]
  assertEquals(links.length, 2)
  assertEquals(await verifyChain(links), { ok: true, length: 2, head: links[1]!.hash })
  const l = links[1]!
  assertEquals(await linkHash(l.prev_hash, l.seq, l.sealed_at, l.content_digest), l.hash)
})

itest("private tables and functions are out of the browser's reach", async () => {
  const letters = await fetch(`${API}/rest/v1/letters?select=*`, {
    headers: { apikey: PUBLISHABLE },
  })
  await letters.body?.cancel()
  assertNotEquals(letters.status, 200)
  const rpc = await fetch(`${API}/rest/v1/rpc/public_stats`, {
    method: 'POST',
    headers: { apikey: PUBLISHABLE, 'Content-Type': 'application/json' },
    body: '{}',
  })
  await rpc.body?.cancel()
  assertNotEquals(rpc.status, 200)
  const asUser = await fetch(`${API}/rest/v1/rpc/admin_list_reports`, {
    method: 'POST',
    headers: {
      apikey: PUBLISHABLE,
      Authorization: `Bearer ${a.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_admin: a.userId }),
  })
  await asUser.body?.cancel()
  assertNotEquals(asUser.status, 200)
})

itest('nobody receives their own letter', async () => {
  const res = await write({ ...a, ip: nextIp() }, letterText('again'))
  assertEquals(res.status, 409)
  assertEquals(res.body.error, 'own_letter')
})

itest("B receives A's letter, C receives B's", async () => {
  b = await visitor()
  const rb = await write(b, letterText('third'))
  assertEquals(rb.status, 200, JSON.stringify(rb.body))
  assertEquals((rb.body.received as { seq: number; text: string }).text, letterText('second'))
  c = await visitor()
  const rc = await write(c, letterText('fourth'))
  assertEquals((rc.body.received as { seq: number }).seq, 3)
})

itest('one letter per session per day', async () => {
  const res = await write({ ...b, ip: nextIp() }, letterText('greedy'))
  assertEquals(res.status, 429)
  assertEquals(res.body.error, 'limit_writer')
})

itest('refused, self-harm and unscreenable letters are not stored', async () => {
  const d = await visitor()
  const before = await chainLength()
  const refused = await write(d, `${letterText('refused')} STUB_REFUSE`)
  assertEquals(refused.status, 422)
  assertEquals(refused.body.error, 'refuse')
  assertEquals(refused.body.reason, 'abuse')
  const selfHarm = await write(d, `${letterText('worried')} STUB_SELFHARM`)
  assertEquals(selfHarm.status, 422)
  assertEquals(selfHarm.body.reason, 'self_harm')
  assert(String(selfHarm.body.helpline).includes('14416'))
  const revise = await write(d, `${letterText('named')} STUB_REVISE`)
  assertEquals(revise.body.error, 'revise')
  const down = await write(d, `${letterText('outage')} STUB_FAIL`)
  assertEquals(down.status, 503)
  assertEquals(down.body.error, 'screening_unavailable')
  assertEquals(await chainLength(), before)
  const [row] =
    await sql`select count(*)::int as n from private.letters where writer_id = ${d.userId}`
  assertEquals(row!.n, 0)
})

itest('three letters per network per day', async () => {
  const shared = nextIp()
  for (const label of ['fifth', 'sixth', 'seventh']) {
    const res = await write(await visitor(shared), letterText(label))
    assertEquals(res.status, 200, `${label}: ${JSON.stringify(res.body)}`)
  }
  const fourth = await write(await visitor(shared), letterText('eighth'))
  assertEquals(fourth.status, 429)
  assertEquals(fourth.body.error, 'limit_ip')
})

itest('five writers at once each get a different letter', async () => {
  const before = await chainLength()
  const writers = await Promise.all(Array.from({ length: 5 }, () => visitor()))
  const results = await Promise.all(writers.map((w, i) => write(w, letterText(`parallel ${i}`))))
  for (const r of results) assertEquals(r.status, 200, JSON.stringify(r.body))
  const received = results.map((r) => (r.body.received as { seq: number }).seq)
  const sealed = results.map((r) => (r.body.yours as { seq: number }).seq)
  assertEquals(new Set(received).size, 5)
  assertEquals(new Set(sealed).size, 5)
  assertEquals(await chainLength(), before + 5)
  const links =
    await sql`select seq::int, sealed_at, content_digest, prev_hash, hash from public.chain_links`
  const check = await verifyChain(
    links.map((l) => ({
      ...l,
      sealed_at: new Date(l.sealed_at).toISOString(),
    })) as unknown as Link[],
  )
  assertEquals(check.ok, true)
  const [sealedCount] =
    await sql`select count(*)::int as n from public.chain_links where status = 'sealed'`
  assertEquals(sealedCount!.n, 1)
})

itest('GET with a session lists what it wrote and received', async () => {
  const res = await call('letter', { who: b })
  const mine = res.body.mine as Array<{ seq: number; role: string; reportable: boolean }>
  assertEquals(mine.map((m) => [m.seq, m.role]), [[3, 'wrote'], [2, 'received']])
  assertEquals(mine.find((m) => m.seq === 2)?.reportable, true)
  assertEquals(res.body.chainLength, await chainLength())
})

itest('only the reader can report a letter, once', async () => {
  const notMine = await call('report', { who: c, body: { seq: 2, reason: 'rude' } })
  assertEquals(notMine.status, 403)
  const empty = await call('report', { who: b, body: { seq: 2, reason: '  ' } })
  assertEquals(empty.status, 422)
  const ok = await call('report', { who: b, body: { seq: 2, reason: 'It was unkind.' } })
  assertEquals(ok.status, 200, JSON.stringify(ok.body))
  const again = await call('report', { who: b, body: { seq: 2, reason: 'Again' } })
  assertEquals(again.status, 409)
  const [row] = await sql`select held from private.letters where seq = 2`
  assertEquals(row!.held, true)
})

itest('the envelope image is public, fresh and shows the chain', async () => {
  for (const theme of ['light', 'dark']) {
    const res = await fetch(`${API}/functions/v1/envelope?theme=${theme}`)
    assertEquals(res.status, 200)
    assertEquals(res.headers.get('content-type'), 'image/svg+xml; charset=utf-8')
    assert(res.headers.get('cache-control')?.includes('no-cache'))
    const svg = await res.text()
    assert(svg.startsWith('<svg'))
    assert(svg.includes(`${await chainLength()} letters passed hand to hand`))
    assert(!svg.includes('test chain'), 'no letter text in the image')
  }
})
