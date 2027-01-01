import { assert, assertEquals, assertMatch } from '@std/assert'
import { XMLValidator } from 'npm:fast-xml-parser@5.12.2'
import {
  envelopeKind,
  type EnvelopeState,
  escapeXml,
  renderEnvelope,
  ROW_SEALS,
  type SealLink,
  timeAgo,
} from '../../supabase/functions/_shared/svg.ts'
import { sealHex, sealHsl } from '../../supabase/functions/_shared/seal.ts'

const now = new Date('2027-01-02T12:00:00Z')
// A deterministic, well-spread fake hash per letter number.
function hashOf(seq: number): string {
  let x = Math.imul(seq, 2654435761) >>> 0
  let out = ''
  while (out.length < 64) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0
    out += (x >>> 8).toString(16).padStart(6, '0').slice(-6)
  }
  return out.slice(0, 64)
}
const linksUpTo = (head: number): SealLink[] =>
  Array.from({ length: head }, (_, i) => ({
    seq: i + 1,
    hash: hashOf(i + 1),
    status: i + 1 === head ? 'sealed' : 'opened',
  }))
const base: EnvelopeState = {
  paused: false,
  chainLength: 42,
  headSeq: 42,
  headHash: '9f0af62dc81e2ef19e78d747e39316c26b22ee622be811c82b5af68297dea053',
  headSealedAt: '2027-01-02T09:00:00.000Z',
  lastOpenedAt: '2027-01-02T09:00:00.000Z',
  links: linksUpTo(42),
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
    links: [],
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
  assertMatch(svg, />No\. 42</)
})

Deno.test('the row shows the newest seals, oldest on the left, with the head marked', () => {
  const svg = renderEnvelope(base, 'light', now)
  assertMatch(svg, /THE CHAIN · THE LATEST 20 OF 42 · NEWEST ON THE RIGHT/)
  const numbers = [...svg.matchAll(/>#(\d+)</g)].map((m) => Number(m[1]))
  assertEquals(numbers.length, ROW_SEALS)
  assertEquals(numbers[0], 42 - ROW_SEALS + 1)
  assertEquals(numbers.at(-1), 42)
  assertMatch(svg, />WAITING</)
  // Each seal wears its hash's colour, the same one the page uses.
  assert(svg.includes(`fill="${sealHex(hashOf(42))}"`))
  assert(svg.includes(`fill="${sealHex(hashOf(23))}"`))
  assertEquals(svg.includes(`fill="${sealHex(hashOf(22))}"`), false)
})

Deno.test('a short chain shows every seal, and an empty one says where seals will go', () => {
  const short = renderEnvelope(
    { ...base, chainLength: 3, headSeq: 3, links: linksUpTo(3) },
    'dark',
    now,
  )
  assertMatch(short, /EVERY LETTER SO FAR/)
  assertEquals([...short.matchAll(/>#(\d+)</g)].length, 3)
  const empty = renderEnvelope(states.empty!, 'light', now)
  assertMatch(empty, /The first seal will appear here\./)
  assertEquals(empty.includes('WAITING'), false)
})

Deno.test('a withdrawn seal is grey, and no seal is waiting once the head is opened', () => {
  const links = linksUpTo(5).map((l) =>
    l.seq === 3 ? { ...l, status: 'withdrawn' } : l.seq === 5 ? { ...l, status: 'opened' } : l
  )
  const svg = renderEnvelope({ ...base, chainLength: 5, headSeq: 5, links }, 'light', now)
  assertEquals(svg.includes(`fill="${sealHex(hashOf(3))}"`), false)
  assertMatch(svg, /fill="#8a8276" opacity="0\.55"/)
  assertEquals(svg.includes('WAITING'), false)
})

Deno.test("seal colours: the hex is the same colour as the page's hsl()", () => {
  for (const seq of [1, 2, 17, 99, 1234]) {
    const [h, s, l] = sealHsl(hashOf(seq))
    const hex = sealHex(hashOf(seq))
    assertMatch(hex, /^#[0-9a-f]{6}$/)
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [
      number,
      number,
      number,
    ]
    const max = Math.max(r, g, b), min = Math.min(r, g, b)
    const light = (max + min) / 2
    const sat = (max - min) / (1 - Math.abs(2 * light - 1))
    const hue = max === r
      ? (60 * ((g - b) / (max - min)) + 360) % 360
      : max === g
      ? 60 * ((b - r) / (max - min)) + 120
      : 60 * ((r - g) / (max - min)) + 240
    assert(Math.abs(light * 100 - l) < 1, `lightness for #${seq}`)
    assert(Math.abs(sat * 100 - s) < 1.5, `saturation for #${seq}`)
    assert(Math.min(Math.abs(hue - h), 360 - Math.abs(hue - h)) < 2, `hue for #${seq}`)
  }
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
