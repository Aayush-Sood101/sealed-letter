import { assertEquals, assertRejects } from '@std/assert'
import { verifyTurnstile } from '../../supabase/functions/_shared/turnstile.ts'

function fake(response: () => Response | Promise<Response>) {
  const seen: FormData[] = []
  const impl = ((_url: string, init?: RequestInit) => {
    seen.push(init?.body as FormData)
    return Promise.resolve(response())
  }) as typeof fetch
  return { impl, seen }
}

const TOKEN = 'XXXX.DUMMY.TOKEN.XXXX'

Deno.test('a token Cloudflare accepts passes, with secret, token and IP sent', async () => {
  const { impl, seen } = fake(() => Response.json({ success: true }))
  assertEquals(await verifyTurnstile(TOKEN, 's3cret', '203.0.113.9', impl), true)
  assertEquals(seen[0]!.get('secret'), 's3cret')
  assertEquals(seen[0]!.get('response'), TOKEN)
  assertEquals(seen[0]!.get('remoteip'), '203.0.113.9')
})

Deno.test('a rejected token, an HTTP error or a network failure fails', async () => {
  for (
    const response of [
      () => Response.json({ success: false, 'error-codes': ['invalid-input-response'] }),
      () => new Response('oops', { status: 500 }),
      () => Promise.reject(new TypeError('network')),
    ]
  ) {
    assertEquals(await verifyTurnstile(TOKEN, 's', null, fake(response).impl), false)
  }
})

Deno.test('missing or absurd tokens fail without a network call', async () => {
  const { impl, seen } = fake(() => Response.json({ success: true }))
  for (const token of [undefined, '', 'short', 42, 'x'.repeat(5000)]) {
    assertEquals(await verifyTurnstile(token, 's', null, impl), false)
  }
  assertEquals(seen.length, 0)
})

Deno.test('IPv6 /64 keys are not sent as an IP', async () => {
  const { impl, seen } = fake(() => Response.json({ success: true }))
  await verifyTurnstile(TOKEN, 's', '2001:0db8:0001:0002::/64', impl)
  assertEquals(seen[0]!.get('remoteip'), null)
})

Deno.test('a missing secret is a configuration error', async () => {
  await assertRejects(() => verifyTurnstile(TOKEN, undefined, null), Error, 'TURNSTILE_SECRET')
})
