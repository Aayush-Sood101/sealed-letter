// The owner's tools, end to end. The owner can act on reported letters and nothing else, and
// every read is counted publicly.
import { assert, assertEquals } from '@std/assert'
import { createClient } from 'npm:@supabase/supabase-js@2.121.0'
import {
  API,
  call,
  CAPTCHA,
  chainLength,
  itest,
  letterText,
  nextIp,
  PUBLISHABLE,
  resetChain,
  sql,
  type Visitor,
  visitor,
  write,
} from './helpers.ts'

let owner: Visitor
let stranger: Visitor
let v1: Visitor
let v2: Visitor
let v3: Visitor
const FIRST = letterText("owner's first")

const admin = (who: Visitor, body: Record<string, unknown>) => call('admin', { who, body })

async function readsByOwner(): Promise<number> {
  return Number((await call('letter')).body.readsByOwner)
}

itest('setup: an owner account and an empty chain', async () => {
  await resetChain()
  const service = createClient(API, Deno.env.get('SUPABASE_SECRET_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const email = `owner-${crypto.randomUUID()}@example.test`
  const password = crypto.randomUUID()
  const created = await service.auth.admin.createUser({ email, password, email_confirm: true })
  if (created.error) throw created.error
  const client = createClient(API, PUBLISHABLE, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const signedIn = await client.auth.signInWithPassword({
    email,
    password,
    options: { captchaToken: CAPTCHA },
  })
  if (signedIn.error || !signedIn.data.session) throw signedIn.error
  owner = { token: signedIn.data.session.access_token, userId: created.data.user!.id, ip: nextIp() }
  await sql`insert into private.admins (user_id) values (${owner.userId})`
  stranger = await visitor()
})

itest('whoami tells the owner apart; every other action is refused to visitors', async () => {
  assertEquals((await admin(owner, { action: 'whoami' })).body, { admin: true })
  assertEquals((await admin(stranger, { action: 'whoami' })).body, { admin: false })
  assertEquals((await call('admin', { body: { action: 'whoami' } })).status, 401)
  for (const action of ['list_reports', 'read', 'dismiss', 'withdraw', 'ban', 'pause', 'seed']) {
    const res = await admin(stranger, { action, reportId: 1, text: FIRST, paused: true })
    assertEquals(res.status, 403, action)
  }
})

itest('the owner writes letter #1, screened like any other', async () => {
  assertEquals((await admin(owner, { action: 'seed', text: 'short' })).status, 422)
  const phone = await admin(owner, { action: 'seed', text: `${FIRST} Call 98765 43210.` })
  assertEquals(phone.body.rule, 'phone')
  const refused = await admin(owner, { action: 'seed', text: `${FIRST} STUB_REFUSE` })
  assertEquals(refused.body.error, 'refuse')
  assertEquals(await chainLength(), 0)
  assertEquals((await admin(owner, { action: 'seed', text: FIRST })).body, { seq: 1 })
  assertEquals((await admin(owner, { action: 'seed', text: FIRST })).status, 409)
})

itest('visitors pass letters along', async () => {
  v1 = await visitor()
  assertEquals(((await write(v1, letterText('v1'))).body.received as { text: string }).text, FIRST)
  v2 = await visitor()
  assertEquals((await write(v2, letterText('v2'))).status, 200)
})

itest('there is no way to read a letter nobody reported', async () => {
  assertEquals((await admin(owner, { action: 'list_reports' })).body, { reports: [] })
  const res = await admin(owner, { action: 'read', reportId: 1 })
  assertEquals(res.status, 404)
  assertEquals(res.body.error, 'no_open_report')
  assertEquals(await readsByOwner(), 0)
})

itest('a reported letter can be read once reported, and the read is counted', async () => {
  assertEquals(
    (await call('report', { who: v2, body: { seq: 2, reason: 'It was cruel.' } })).status,
    200,
  )
  const list = await admin(owner, { action: 'list_reports' })
  const reports = list.body.reports as Array<Record<string, unknown>>
  assertEquals(reports.length, 1)
  assertEquals(reports[0]!.seq, 2)
  assertEquals(reports[0]!.status, 'open')
  assertEquals(reports[0]!.timesRead, 0)
  assert(!JSON.stringify(list.body).includes('test chain'), 'the list never includes text')

  const read = await admin(owner, { action: 'read', reportId: reports[0]!.id })
  assertEquals(read.status, 200, JSON.stringify(read.body))
  assertEquals(read.body.text, letterText('v1'))
  assertEquals(read.body.writerId, v1.userId)
  assertEquals(read.body.reportReason, 'It was cruel.')
  assertEquals(await readsByOwner(), 1)
  const [log] =
    await sql`select count(*)::int as n from private.admin_reads where admin_id = ${owner.userId}`
  assertEquals(log!.n, 1)
  const notice = ((await call('letter')).body.notice as string[]).join(' ')
  assert(notice.includes("Letters I've read so far: 1."))
})

itest('the owner bans the writer and withdraws the letter', async () => {
  const [report] = await sql`select id::int from private.reports where seq = 2`
  assertEquals((await admin(owner, { action: 'ban', reportId: report!.id })).status, 200)
  const banned = await write({ ...v1, ip: nextIp() }, letterText('banned'))
  assertEquals(banned.status, 403)
  assertEquals(banned.body.error, 'blocked')
  const sameNetwork = await write(await visitor(v1.ip), letterText('same network'))
  assertEquals(sameNetwork.body.error, 'blocked')

  assertEquals((await admin(owner, { action: 'withdraw', reportId: report!.id })).status, 200)
  const [link] = await sql`select status, hash from public.chain_links where seq = 2`
  assertEquals(link!.status, 'withdrawn')
  assertEquals((await admin(owner, { action: 'read', reportId: report!.id })).status, 410)
  const res = await fetch(`${API}/rest/v1/chain_links?seq=eq.2&select=hash`, {
    headers: { apikey: PUBLISHABLE },
  })
  assertEquals(((await res.json()) as Array<{ hash: string }>)[0]!.hash, link!.hash)
})

itest('a dismissed report no longer unlocks the letter', async () => {
  v3 = await visitor()
  assertEquals((await write(v3, letterText('v3'))).status, 200)
  assertEquals(
    (await call('report', { who: v3, body: { seq: 3, reason: 'Not sure.' } })).status,
    200,
  )
  const [report] = await sql`select id::int from private.reports where seq = 3`
  assertEquals((await admin(owner, { action: 'dismiss', reportId: report!.id })).status, 200)
  const [row] = await sql`select held from private.letters where seq = 3`
  assertEquals(row!.held, false)
  assertEquals((await admin(owner, { action: 'read', reportId: report!.id })).status, 404)
  assertEquals(await readsByOwner(), 1)
})

itest('the owner can pause and restart the desk', async () => {
  assertEquals((await admin(owner, { action: 'pause', paused: true })).body, { paused: true })
  assertEquals((await call('letter')).body.paused, true)
  const res = await write(await visitor(), letterText('paused'))
  assertEquals(res.status, 423)
  assertEquals((await admin(owner, { action: 'pause', paused: false })).body, { paused: false })
})
