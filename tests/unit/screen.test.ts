import { assertEquals, assertRejects, assertThrows } from '@std/assert'
import {
  makeScreener,
  normalizeVerdict,
  parseScreenerName,
  ScreeningUnavailable,
  SYSTEM_INSTRUCTION,
} from '../../supabase/functions/_shared/screen.ts'
import { buildNotice, HELPLINE, reasonMessage } from '../../supabase/functions/_shared/notice.ts'
import { REASONS } from '../../supabase/functions/_shared/screen.ts'

type Call = { url: string; init: RequestInit }

function fakeFetch(responses: Array<() => Response | Promise<Response>>) {
  const calls: Call[] = []
  const impl = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    const next = responses.shift()
    if (!next) throw new Error('unexpected request')
    return Promise.resolve(next())
  }
  return { impl: impl as typeof fetch, calls }
}

const answer = (obj: unknown, finishReason = 'STOP') => () =>
  Response.json({
    candidates: [{ finishReason, content: { parts: [{ text: JSON.stringify(obj) }] } }],
  })

const gemini = (responses: Array<() => Response | Promise<Response>>) => {
  const fake = fakeFetch(responses)
  const screener = makeScreener('gemini-free', {
    apiKey: 'k3y',
    fetchImpl: fake.impl,
    sleep: () => Promise.resolve(),
  })
  return { screener, calls: fake.calls }
}

const LETTER = 'Dear stranger, the first job is scary and then it is not.'

Deno.test('sends the letter as data, with the key in a header and a JSON schema', async () => {
  const { screener, calls } = gemini([answer({ verdict: 'pass', reason: 'none', note: 'Lovely.' })])
  assertEquals(await screener.screen(LETTER), { verdict: 'pass', reason: 'none', note: 'Lovely.' })
  const call = calls[0]!
  assertEquals(
    call.url,
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
  )
  assertEquals((call.init.headers as Record<string, string>)['x-goog-api-key'], 'k3y')
  const body = JSON.parse(String(call.init.body))
  assertEquals(body.contents[0].parts[0].text, LETTER)
  assertEquals(body.systemInstruction.parts[0].text, SYSTEM_INSTRUCTION)
  assertEquals(body.generationConfig.responseMimeType, 'application/json')
  assertEquals(body.generationConfig.thinkingConfig, { thinkingBudget: 0 })
})

Deno.test('revise and refuse verdicts come through', async () => {
  const { screener } = gemini([
    answer({ verdict: 'revise', reason: 'personal_details', note: 'Remove the name.' }),
    answer({ verdict: 'refuse', reason: 'self_harm', note: 'Please reach out.' }),
  ])
  assertEquals((await screener.screen(LETTER)).verdict, 'revise')
  assertEquals(await screener.screen(LETTER), {
    verdict: 'refuse',
    reason: 'self_harm',
    note: 'Please reach out.',
  })
})

Deno.test('a safety block counts as a refusal', async () => {
  const { screener } = gemini([
    () => Response.json({ promptFeedback: { blockReason: 'SAFETY' } }),
    () =>
      Response.json({
        candidates: [{
          finishReason: 'SAFETY',
          safetyRatings: [{ category: 'HARM_CATEGORY_HATE_SPEECH', blocked: true }],
        }],
      }),
  ])
  assertEquals((await screener.screen(LETTER)).verdict, 'refuse')
  assertEquals((await screener.screen(LETTER)).reason, 'hate')
})

Deno.test('a 429 is retried once, then succeeds', async () => {
  const { screener, calls } = gemini([
    () => new Response('{}', { status: 429 }),
    answer({ verdict: 'pass', reason: 'none', note: '' }),
  ])
  assertEquals((await screener.screen(LETTER)).verdict, 'pass')
  assertEquals(calls.length, 2)
})

Deno.test('failures fail closed', async () => {
  const cases: Array<Array<() => Response | Promise<Response>>> = [
    [() => new Response('{}', { status: 500 }), () => new Response('{}', { status: 503 })],
    [() => new Response('{}', { status: 403 })],
    [
      () => Response.json({ candidates: [{ content: { parts: [{ text: 'not json' }] } }] }),
      () => Response.json({ candidates: [{ content: { parts: [{ text: '{' }] } }] }),
    ],
    [() => Response.json({ candidates: [] })],
    [answer({ verdict: 'maybe', reason: 'none', note: '' })],
    [
      () => Promise.reject(new DOMException('timed out', 'TimeoutError')),
      () => Promise.reject(new TypeError('network')),
    ],
  ]
  for (const responses of cases) {
    const { screener } = gemini(responses)
    await assertRejects(() => screener.screen(LETTER), ScreeningUnavailable)
  }
})

Deno.test('a missing key fails closed', async () => {
  const screener = makeScreener('gemini-free', { apiKey: undefined })
  await assertRejects(() => screener.screen(LETTER), ScreeningUnavailable, 'GEMINI_API_KEY')
})

Deno.test('inconsistent verdicts are made cautious', () => {
  assertEquals(normalizeVerdict({ verdict: 'pass', reason: 'threat', note: '' }).verdict, 'refuse')
  assertEquals(normalizeVerdict({ verdict: 'pass', reason: 'spam', note: '' }).verdict, 'revise')
  assertEquals(normalizeVerdict({ verdict: 'revise', reason: 'hate', note: '' }).verdict, 'refuse')
  assertEquals(normalizeVerdict({ verdict: 'refuse', reason: 'none', note: '' }).reason, 'abuse')
  assertEquals(normalizeVerdict({ verdict: 'pass', reason: 'odd', note: 'x'.repeat(300) }), {
    verdict: 'pass',
    reason: 'none',
    note: 'x'.repeat(120),
  })
})

Deno.test('the stub screener is deterministic', async () => {
  const stub = makeScreener('stub')
  assertEquals((await stub.screen('fine')).verdict, 'pass')
  assertEquals((await stub.screen('STUB_REFUSE')).verdict, 'refuse')
  assertEquals((await stub.screen('STUB_SELFHARM')).reason, 'self_harm')
  assertEquals((await stub.screen('STUB_REVISE')).verdict, 'revise')
  await assertRejects(() => stub.screen('STUB_FAIL'), ScreeningUnavailable)
})

Deno.test('SCREENER must be set to a known value', () => {
  assertEquals(parseScreenerName('gemini-free'), 'gemini-free')
  assertThrows(() => parseScreenerName(undefined))
  assertThrows(() => parseScreenerName('openai'))
})

Deno.test('every notice mentions screening, 30 days and reports, and the free one names Google', () => {
  for (const name of ['gemini-free', 'gemini-paid', 'stub'] as const) {
    const text = buildNotice(name, 2).join(' ')
    for (const needle of ['30 days', 'report', 'read so far: 2', 'identifies you']) {
      assertEquals(text.includes(needle), true, `${name} notice should mention "${needle}"`)
    }
  }
  assertEquals(buildNotice('gemini-free', 0).join(' ').includes('Google may keep'), true)
  assertEquals(buildNotice('gemini-paid', 0).join(' ').includes('Google may keep'), false)
  assertEquals(buildNotice('stub', 0).join(' ').includes('Test mode'), true)
})

Deno.test('every reason except none has a message, and the helpline has the numbers', () => {
  for (const reason of REASONS) {
    assertEquals(reasonMessage(reason).length > 0, reason !== 'none', reason)
  }
  assertEquals(HELPLINE.includes('14416'), true)
  assertEquals(HELPLINE.includes('1-800-891-4416'), true)
})
