// The envelope shown in the GitHub profile README. Self-contained SVG: no fonts, images, links or
// scripts, because GitHub proxies README images and shows them through <img>. It draws only
// public chain data: numbers, times, hashes and statuses. Never any letter text.
import { sealHex } from './seal.ts'

export type SealLink = { seq: number; hash: string; status: string }

export type EnvelopeState = {
  paused: boolean
  chainLength: number
  headSeq: number | null
  headHash: string | null
  headSealedAt: string | null
  lastOpenedAt: string | null
  /** The latest links, in any order. Only the newest ROW_SEALS are drawn. */
  links?: SealLink[]
}

export type EnvelopeKind = 'sealed' | 'opened' | 'resting' | 'empty'

export const WIDTH = 880
export const HEIGHT = 404
export const ROW_SEALS = 20
const JUST_OPENED_MS = 10 * 60 * 1000

const THEMES = {
  light: {
    bg: '#f4f0e6',
    border: '#d6cdb9',
    rule: '#1c1a16',
    ruleSoft: '#cdc5b3',
    title: '#1c1a16',
    text: '#4b463d',
    muted: '#777064',
    accent: '#a32b14',
    button: '#1c1a16',
    buttonText: '#f4f0e6',
    envelopeEdge: 'rgba(28,26,22,0.2)',
    thread: '#8f887a',
    headRing: '#4b463d',
  },
  dark: {
    bg: '#161511',
    border: '#3b3830',
    rule: '#ece6d8',
    ruleSoft: '#3b3830',
    title: '#ece6d8',
    text: '#c3bbab',
    muted: '#8f8879',
    accent: '#ef7a5f',
    button: '#ece6d8',
    buttonText: '#161511',
    envelopeEdge: 'rgba(0,0,0,0.5)',
    thread: '#6d675b',
    headRing: '#c3bbab',
  },
} as const

// Paper stays paper in both themes.
const PAPER = {
  envelope: '#f6f0e1',
  stamp: '#fffdf7',
  ink: '#1c1a16',
  inkSoft: '#5b554a',
  red: '#c1351c',
  redDark: '#7f1f0c',
  blue: '#22418f',
  grey: '#8a8276',
}

export type Theme = keyof typeof THEMES

const SERIF = "Georgia, 'Iowan Old Style', 'Times New Roman', serif"
const MONO = "'Courier New', Courier, ui-monospace, SFMono-Regular, Menlo, monospace"

export function escapeXml(value: unknown): string {
  return String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!,
  )
}

export function envelopeKind(state: EnvelopeState, now: Date): EnvelopeKind {
  if (state.paused) return 'resting'
  if (!state.headSeq || state.chainLength === 0) return 'empty'
  const opened = state.lastOpenedAt ? Date.parse(state.lastOpenedAt) : NaN
  if (!Number.isNaN(opened) && now.getTime() - opened < JUST_OPENED_MS) return 'opened'
  return 'sealed'
}

export function timeAgo(iso: string | null, now: Date): string {
  if (!iso) return ''
  const ms = now.getTime() - Date.parse(iso)
  if (Number.isNaN(ms)) return ''
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  if (days < 60) return `${days} ${days === 1 ? 'day' : 'days'} ago`
  return `${Math.floor(days / 30)} months ago`
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

function postmarkDate(iso: string | null): [string, string] {
  const date = iso ? new Date(iso) : null
  if (!date || Number.isNaN(date.getTime())) return ['', '']
  return [`${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`, String(date.getUTCFullYear())]
}

const f = (n: number) => (Math.round(n * 10) / 10).toString()

type Point = [number, number]

// Clips a convex polygon to the half-plane a*x + b*y <= c (Sutherland–Hodgman, one edge).
function clip(points: Point[], a: number, b: number, c: number): Point[] {
  const out: Point[] = []
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!, q = points[(i + 1) % points.length]!
    const pIn = a * p[0] + b * p[1] <= c, qIn = a * q[0] + b * q[1] <= c
    if (pIn) out.push(p)
    if (pIn !== qIn) {
      const t = (c - a * p[0] - b * p[1]) / (a * (q[0] - p[0]) + b * (q[1] - p[1]))
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])])
    }
  }
  return out
}

// Diagonal red and blue air-mail stripes across a rectangle. The inner paper is drawn on top.
function airmailStripes(x: number, y: number, w: number, h: number): string {
  const rect: Point[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
  const period = 54
  const shapes: string[] = []
  for (let k = -Math.ceil(h / period) - 1; k * period < w + h; k++) {
    for (const [offset, width, color] of [[0, 18, PAPER.red], [27, 18, PAPER.blue]] as const) {
      // Band between the lines x - y = c and x - y = c + width (stripes at 45 degrees).
      const c = x - y + k * period + offset
      let band = clip(rect, -1, 1, -c)
      band = clip(band, 1, -1, c + width)
      if (band.length >= 3) {
        shapes.push(
          `<polygon points="${
            band.map((p) => `${f(p[0])},${f(p[1])}`).join(' ')
          }" fill="${color}"/>`,
        )
      }
    }
  }
  return shapes.join('')
}

function envelope(kind: EnvelopeKind, state: EnvelopeState, theme: (typeof THEMES)[Theme]) {
  const x = 40, y = 40, w = 330, h = 204
  const band = 10
  const stampX = x + w - 92, stampY = y + 20, stampW = 70, stampH = 84
  const face = kind === 'resting' ? PAPER.grey : PAPER.red
  const number = state.headSeq && kind !== 'empty' ? `No. ${state.headSeq}` : '—'
  const perforations: string[] = []
  for (let i = 0; i <= stampW; i += 7) {
    perforations.push(
      `<circle cx="${stampX + i}" cy="${stampY}" r="2.2"/><circle cx="${stampX + i}" cy="${
        stampY + stampH
      }" r="2.2"/>`,
    )
  }
  for (let j = 7; j < stampH; j += 7) {
    perforations.push(
      `<circle cx="${stampX}" cy="${stampY + j}" r="2.2"/><circle cx="${stampX + stampW}" cy="${
        stampY + j
      }" r="2.2"/>`,
    )
  }
  const [day, year] = postmarkDate(kind === 'opened' ? state.lastOpenedAt : state.headSealedAt)
  const pmInk = kind === 'opened' ? PAPER.red : PAPER.ink
  const pmX = stampX - 34, pmY = stampY + 36
  const postmark = kind === 'empty'
    ? ''
    : `<g class="postmark" opacity="0.78" transform="rotate(-9 ${pmX} ${pmY})">
<g fill="none" stroke="${pmInk}" stroke-width="1.8">
${
      [0, 1, 2, 3, 4].map((i) =>
        `<path d="M${pmX - 130} ${
          pmY - 20 + i * 10
        } q 9 -6 18 0 t 18 0 t 18 0 t 18 0 t 18 0 t 18 0"/>`
      ).join('')
    }
<circle cx="${pmX}" cy="${pmY}" r="36" stroke-width="2.2"/>
<circle cx="${pmX}" cy="${pmY}" r="28" stroke-width="1"/>
</g>
<g fill="${pmInk}" font-family="${MONO}" font-weight="700" text-anchor="middle">
<text x="${pmX}" y="${pmY - 12}" font-size="7" letter-spacing="1">${
      kind === 'opened' ? 'OPENED' : 'SEALED'
    }</text>
<text x="${pmX}" y="${pmY + 3}" font-size="11">${escapeXml(day)}</text>
<text x="${pmX}" y="${pmY + 16}" font-size="10">${escapeXml(year)}</text>
</g>
</g>`
  return `<g class="env" transform="rotate(-1.6 ${x + w / 2} ${y + h / 2})">
<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${PAPER.envelope}"/>
${airmailStripes(x, y, w, h)}
<rect x="${x + band}" y="${y + band}" width="${w - band * 2}" height="${
    h - band * 2
  }" fill="${PAPER.envelope}"/>
<rect x="${x + 0.5}" y="${y + 0.5}" width="${w - 1}" height="${
    h - 1
  }" fill="none" stroke="${theme.envelopeEdge}"/>
<rect x="${x + 24}" y="${
    y + 24
  }" width="150" height="18" fill="none" stroke="${PAPER.blue}" stroke-width="1.3"/>
<text x="${x + 99}" y="${
    y + 37
  }" text-anchor="middle" font-family="${MONO}" font-size="8.5" font-weight="700" letter-spacing="0.6" fill="${PAPER.blue}">PAR AVION · BY AIR MAIL</text>
<text x="${x + 78}" y="${
    y + 124
  }" font-family="${SERIF}" font-style="italic" font-size="13" fill="${PAPER.inkSoft}">To</text>
<text x="${x + 78}" y="${
    y + 146
  }" font-family="${MONO}" font-size="13.5" fill="${PAPER.ink}">whoever writes next</text>
<line x1="${x + 78}" y1="${y + 152}" x2="${x + w - 40}" y2="${
    y + 152
  }" stroke="${PAPER.ink}" stroke-opacity="0.28"/>
<text x="${x + 78}" y="${
    y + 172
  }" font-family="${MONO}" font-size="13.5" fill="${PAPER.ink}">c/o The Sealed Letter</text>
<line x1="${x + 78}" y1="${y + 178}" x2="${x + w - 40}" y2="${
    y + 178
  }" stroke="${PAPER.ink}" stroke-opacity="0.28"/>
<g transform="rotate(3 ${stampX + stampW / 2} ${stampY + stampH / 2})">
<rect x="${stampX}" y="${stampY}" width="${stampW}" height="${stampH}" fill="${PAPER.stamp}"/>
<g fill="${PAPER.envelope}">${perforations.join('')}</g>
<rect x="${stampX + 6}" y="${stampY + 6}" width="${stampW - 12}" height="${
    stampH - 12
  }" fill="${face}"/>
<circle cx="${stampX + stampW / 2}" cy="${stampY + 30}" r="11" fill="#fff6ec"/><circle cx="${
    stampX + stampW / 2
  }" cy="${
    stampY + 30
  }" r="6.5" fill="none" stroke="${PAPER.redDark}" stroke-opacity="0.5" stroke-width="1.4"/>
<text x="${stampX + stampW / 2}" y="${
    stampY + 59
  }" text-anchor="middle" font-family="${SERIF}" font-size="13" font-weight="700" fill="#fff6ec">${
    escapeXml(number)
  }</text>
<text x="${stampX + stampW / 2}" y="${
    stampY + 72
  }" text-anchor="middle" font-family="${MONO}" font-size="5.2" letter-spacing="0.2" fill="#fff6ec">SEALED LETTER</text>
</g>
${postmark}
</g>`
}

function copy(kind: EnvelopeKind, state: EnvelopeState, now: Date) {
  const passed = state.chainLength
  const letters = `${passed.toLocaleString('en-US')} ${passed === 1 ? 'letter' : 'letters'}`
  const chain = state.headHash ? `chain ${state.headHash.slice(0, 7)}` : ''
  const when = timeAgo(state.headSealedAt, now)
  const join = (...parts: string[]) => parts.filter(Boolean).join(' · ')
  switch (kind) {
    case 'empty':
      return {
        title: 'The first letter is being written',
        lines: ["Soon a stranger's letter will be here,", 'waiting for you.'],
        stats: ['no letters yet', ''],
        cta: 'Look inside',
      }
    case 'resting':
      return {
        title: 'The desk is resting',
        lines: ['Letters will be passed on again soon.', 'The one waiting for you is safe.'],
        stats: [`${letters} so far`, chain],
        cta: 'Look inside',
      }
    case 'opened':
      return {
        title: 'A letter was just opened',
        lines: [
          'Someone read theirs a moment ago.',
          'A new one is already sealed, waiting for you.',
        ],
        stats: [`${letters} passed hand to hand`, chain],
        cta: 'Write yours to open it',
      }
    default:
      return {
        title: 'A letter is waiting for you',
        lines: [
          'The last person here wrote it for you.',
          'To open it, write one for the next stranger.',
        ],
        stats: [`${letters} passed hand to hand`, join(when && `last sealed ${when}`, chain)],
        cta: 'Write yours to open it',
      }
  }
}

// The row of the newest seals, oldest on the left, each with its number.
function sealRow(state: EnvelopeState, theme: (typeof THEMES)[Theme]): string {
  const top = 282
  const rowY = 350
  const x0 = 52
  const step = 39
  const links = [...(state.links ?? [])]
    .filter((l) => Number.isFinite(l.seq) && /^[0-9a-f]{6}/.test(l.hash))
    .sort((a, b) => a.seq - b.seq)
    .slice(-ROW_SEALS)
  const shownOf = state.chainLength > links.length
    ? `the latest ${links.length} of ${state.chainLength.toLocaleString('en-US')}`
    : 'every letter so far'
  const header = `<line x1="40" y1="${top}" x2="${WIDTH - 40}" y2="${top}" stroke="${theme.rule}"/>
<text x="40" y="${
    top + 22
  }" font-family="${MONO}" font-size="11" font-weight="700" letter-spacing="1.4" fill="${theme.muted}">THE CHAIN · ${
    escapeXml(shownOf.toUpperCase())
  } · NEWEST ON THE RIGHT</text>`
  if (links.length === 0) {
    return `${header}
<text x="40" y="${
      rowY + 4
    }" font-family="${MONO}" font-size="13" fill="${theme.muted}">The first seal will appear here.</text>`
  }
  const lastX = x0 + (links.length - 1) * step
  const seals = links.map((l, i) => {
    const cx = x0 + i * step
    const head = i === links.length - 1 && l.status === 'sealed'
    const r = head ? 14 : 11
    const fill = l.status === 'withdrawn' ? PAPER.grey : sealHex(l.hash)
    const ring = head
      ? `<circle cx="${cx}" cy="${rowY}" r="${
        r + 5
      }" fill="none" stroke="${theme.headRing}" stroke-width="1.2" stroke-dasharray="3 3"/>`
      : ''
    const label = `<text x="${cx}" y="${
      rowY + 34
    }" text-anchor="middle" font-family="${MONO}" font-size="10.5"${
      head ? ` font-weight="700" fill="${theme.accent}"` : ` fill="${theme.muted}"`
    }>#${l.seq}</text>`
    return `${ring}<circle cx="${cx}" cy="${rowY}" r="${r}" fill="${fill}"${
      l.status === 'withdrawn' ? ' opacity="0.55"' : ''
    }/><circle cx="${cx}" cy="${rowY}" r="${
      r - 3.5
    }" fill="none" stroke="#000" stroke-opacity="0.2" stroke-width="1.6"/>${label}`
  })
  const head = links[links.length - 1]!
  const waiting = head.status === 'sealed'
    ? `<text x="${lastX}" y="${
      rowY - 24
    }" text-anchor="middle" font-family="${MONO}" font-size="10" font-weight="700" letter-spacing="1" fill="${theme.accent}">WAITING</text>`
    : ''
  return `${header}
<g class="row">
${
    links.length > 1
      ? `<line x1="${x0}" y1="${rowY}" x2="${lastX}" y2="${rowY}" stroke="${theme.thread}"/>`
      : ''
  }
${seals.join('\n')}
${waiting}
</g>`
}

export function renderEnvelope(state: EnvelopeState, themeName: Theme, now = new Date()): string {
  const theme = THEMES[themeName] ?? THEMES.light
  const kind = envelopeKind(state, now)
  const text = copy(kind, state, now)
  const tx = 410
  const cta = `${text.cta.toUpperCase()} →`
  const ctaWidth = Math.round(cta.length * 8.4 + 40)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-labelledby="t d">
<title id="t">${escapeXml(text.title)}</title>
<desc id="d">${
    escapeXml(`${text.lines.join(' ')} ${text.stats.filter(Boolean).join('. ')}.`)
  }</desc>
<style>
.env { animation: settle 0.9s ease-out backwards; }
.postmark { animation: thunk 1.1s 0.5s ease-out backwards; }
.copy { animation: fade 0.9s 0.2s ease-out backwards; }
.row { animation: fade 0.9s 0.5s ease-out backwards; }
@keyframes settle { from { opacity: 0; } }
@keyframes thunk { from { opacity: 0; } }
@keyframes fade { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; } }
</style>
<rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${
    HEIGHT - 1
  }" fill="${theme.bg}" stroke="${theme.border}"/>
${envelope(kind, state, theme)}
<g class="copy">
<text x="${tx}" y="80" font-family="${SERIF}" font-size="31" fill="${theme.title}">${
    escapeXml(text.title)
  }</text>
<text x="${tx}" y="114" font-family="${SERIF}" font-size="17" fill="${theme.text}">${
    escapeXml(text.lines[0])
  }</text>
<text x="${tx}" y="137" font-family="${SERIF}" font-size="17" fill="${theme.text}">${
    escapeXml(text.lines[1])
  }</text>
<text x="${tx}" y="170" font-family="${MONO}" font-size="12.5" fill="${theme.muted}">${
    escapeXml(text.stats[0])
  }</text>
<text x="${tx}" y="189" font-family="${MONO}" font-size="12.5" fill="${theme.muted}">${
    escapeXml(text.stats[1])
  }</text>
<rect x="${tx}" y="208" width="${ctaWidth}" height="40" fill="${theme.button}"/>
<text x="${
    tx + 20
  }" y="233" font-family="${MONO}" font-size="13" font-weight="700" letter-spacing="0.8" fill="${theme.buttonText}">${
    escapeXml(cta)
  }</text>
</g>
${sealRow(state, theme)}
</svg>
`
}
