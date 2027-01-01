import { assert, assertEquals } from '@std/assert'

const url = Deno.env.get('SUPABASE_URL')!
const key = Deno.env.get('SUPABASE_PUBLISHABLE_KEY')!

Deno.test('the local stack answers', async () => {
  const res = await fetch(`${url}/auth/v1/health`, { headers: { apikey: key } })
  await res.body?.cancel()
  assertEquals(res.status, 200)
})

Deno.test('edge functions are served', async () => {
  const res = await fetch(`${url}/functions/v1/letter`)
  await res.body?.cancel()
  assert([200, 503].includes(res.status), `unexpected status ${res.status}`)
})
