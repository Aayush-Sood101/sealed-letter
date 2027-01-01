import { assert, assertEquals, assertMatch } from '@std/assert'
import { XMLValidator } from 'npm:fast-xml-parser@5.12.2'
import {
  envelopeKind,
  type EnvelopeState,
  escapeXml,
  renderEnvelope,
  timeAgo,
} from '../../supabase/functions/_shared/svg.ts'

const now = new Date('2027-01-02T12:00:00Z')
const base: EnvelopeState = {
  paused: false,
  chainLength: 42,
  headSeq: 42,
  headHash: '9f0af62dc81e2ef19e78d747e39316c26b22ee622be811c82b5af68297dea053',
  headSealedAt: '2027-01-02T09:00:00.000Z',
  lastOpenedAt: '2027-01-02T09:00:00.000Z',
}
const states: Record<string, EnvelopeState> = {
  sealed: base,
  opened: { ...base, lastOpenedAt: '2027-01-02T11:55:00.000Z' },
  resting: { ...base, paused: true },
  empty: {
    ...base,
    chainLength: 0,
    headSeq: null,
    headHash: null,
    headSealedAt: null,
    lastOpenedAt: null,
  },
}

Deno.test('each state is detected', () => {
  for (const [kind, state] of Object.entries(states)) assertEquals(envelopeKind(state, now), kind)
})

Deno.test('relative times read naturally', () => {
  assertEquals(timeAgo('2027-01-02T11:59:40Z', now), 'just now')
  assertEquals(timeAgo('2027-01-02T11:15:00Z', now), '45 min ago')
  assertEquals(timeAgo('2027-01-02T09:00:00Z', now), '3 h ago')
  assertEquals(timeAgo('2027-01-01T12:00:00Z', now), '1 day ago')
  assertEquals(timeAgo('2026-12-20T12:00:00Z', now), '13 days ago')
  assertEquals(timeAgo(null, now), '')
})

for (const [kind, state] of Object.entries(states)) {
  for (const theme of ['light', 'dark'] as const) {
    Deno.test(`the ${kind} envelope in ${theme} is valid, small and self-contained`, () => {
      const svg = renderEnvelope(state, theme, now)
      assertEquals(XMLValidator.validate(svg), true)
      assert(new TextEncoder().encode(svg).length < 30_000)
      assertEquals(/<script|<image|href=|@import|url\(/i.test(svg), false)
      assertMatch(svg, /prefers-reduced-motion/)
    })
  }
}

Deno.test('the sealed envelope shows the public numbers', () => {
  const svg = renderEnvelope(base, 'light', now)
  assertMatch(svg, /A letter is waiting for you/)
  assertMatch(svg, />42 letters passed hand to hand</)
  assertMatch(svg, />last sealed 3 h ago · chain 9f0af62</)
  assertMatch(svg, />#42</)
})

Deno.test('text is escaped', () => {
  assertEquals(
    escapeXml(`<a href="x">'&'</a>`),
    '&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;',
  )
  const svg = renderEnvelope({ ...base, headHash: '<script>x</script>' }, 'dark', now)
  assertEquals(XMLValidator.validate(svg), true)
  assertEquals(svg.includes('<script>'), false)
})
