// The envelope shown in the GitHub profile README. Self-contained SVG: no fonts, images or
// scripts, because GitHub proxies README images and shows them through <img>.

export type EnvelopeState = {
  paused: boolean
  chainLength: number
  headSeq: number | null
  headHash: string | null
  headSealedAt: string | null
  lastOpenedAt: string | null
}

export type EnvelopeKind = 'sealed' | 'opened' | 'resting' | 'empty'

export const WIDTH = 880
export const HEIGHT = 260
const JUST_OPENED_MS = 10 * 60 * 1000

const THEMES = {
  light: {
    bg: '#fbf7ef',
    border: '#e6dcc8',
    paper: '#f3e7cf',
    paperEdge: '#d8c7a4',
    flap: '#ead9b8',
    line: '#c9b48c',
    sheet: '#fffdf8',
    wax: '#9d1c1f',
    waxLight: '#c0392b',
    waxDark: '#6e1214',
    waxMuted: '#8a8178',
    title: '#2b2118',
    text: '#5a4a3a',
    muted: '#8a7763',
    pill: '#2b2118',
    pillText: '#fbf7ef',
  },
  dark: {
    bg: '#0f1115',
    border: '#2a2e36',
    paper: '#d8ccb2',
    paperEdge: '#a8987a',
    flap: '#c9bb9d',
    line: '#9c8b6c',
    sheet: '#efe8da',
    wax: '#b3262a',
    waxLight: '#d9463f',
    waxDark: '#741416',
    waxMuted: '#5e5850',
    title: '#f2ece2',
    text: '#c7bcad',
    muted: '#8d8373',
    pill: '#f2ece2',
    pillText: '#0f1115',
  },
} as const

export type Theme = keyof typeof THEMES

const FONT_SERIF = "Georgia, 'Iowan Old Style', 'Palatino Linotype', 'Times New Roman', serif"
const FONT_SANS =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif"
const FONT_MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace"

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

// A wax seal with a slightly irregular rim, drawn around (cx, cy).
function waxSeal(
  cx: number,
  cy: number,
  r: number,
  color: string,
  light: string,
  dark: string,
  label: string,
) {
  const points: string[] = []
  const bumps = 14
  for (let i = 0; i < bumps * 2; i++) {
    const angle = (Math.PI * i) / bumps
    const radius = r + (i % 2 === 0 ? 2.6 : -1.2) + ((i * 7) % 3) * 0.6
    points.push(
      `${(cx + radius * Math.cos(angle)).toFixed(1)},${(cy + radius * Math.sin(angle)).toFixed(1)}`,
    )
  }
  return `<g class="seal">
<polygon points="${points.join(' ')}" fill="${color}"/>
<circle cx="${cx}" cy="${cy}" r="${
    (r * 0.72).toFixed(1)
  }" fill="none" stroke="${dark}" stroke-width="2" opacity="0.7"/>
<circle cx="${cx}" cy="${cy}" r="${
    (r * 0.72).toFixed(1)
  }" fill="none" stroke="${light}" stroke-width="1" opacity="0.5" transform="translate(-0.8,-0.8)"/>
<text x="${cx}" y="${cy + 5}" text-anchor="middle" class="seal-label" fill="${light}">${
    escapeXml(label)
  }</text>
</g>`
}

function envelope(kind: EnvelopeKind, theme: (typeof THEMES)[Theme], headSeq: number | null) {
  const x = 48, y = 52, w = 300, h = 168
  const cx = x + w / 2
  const flapTip = y + h * 0.56
  const seal = kind === 'resting' ? theme.waxMuted : theme.wax
  const label = headSeq ? `#${headSeq}` : '·'
  const body =
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${theme.paper}" stroke="${theme.paperEdge}"/>
<path d="M${x + 3},${y + h - 3} L${cx},${y + h * 0.5} L${x + w - 3},${
      y + h - 3
    }" fill="none" stroke="${theme.line}" stroke-width="1.2"/>`
  if (kind === 'opened') {
    // Flap up, a sheet half out, and the seal broken in two across the opening.
    const oy = 96, oh = 136
    const openBody =
      `<rect x="${x}" y="${oy}" width="${w}" height="${oh}" rx="6" fill="${theme.paper}" stroke="${theme.paperEdge}"/>
<path d="M${x + 3},${oy + oh - 3} L${cx},${oy + oh * 0.45} L${x + w - 3},${
        oy + oh - 3
      }" fill="none" stroke="${theme.line}" stroke-width="1.2"/>`
    const half = (dx: number, rot: number, sweep: 0 | 1) =>
      `<g transform="translate(${
        cx + dx
      } ${oy}) rotate(${rot})"><path d="M0,-17 A17,17 0 0,${sweep} 0,17 L${sweep ? 4 : -4},9 L${
        sweep ? -2 : 2
      },2 L${sweep ? 4 : -4},-6 Z" fill="${seal}" stroke="${theme.waxDark}" stroke-width="1"/></g>`
    return `<g class="env">
<path d="M${x},${oy} L${cx},${oy - 72} L${
      x + w
    },${oy} Z" fill="${theme.flap}" stroke="${theme.paperEdge}" stroke-linejoin="round"/>
<g class="sheet"><rect x="${x + 28}" y="${oy - 50}" width="${w - 56}" height="${
      oh * 0.8
    }" rx="3" fill="${theme.sheet}" stroke="${theme.paperEdge}"/>
${
      [0, 1, 2].map((i) =>
        `<line x1="${x + 48}" y1="${oy - 32 + i * 12}" x2="${
          x + w - 48 - (i === 2 ? 70 : 0)
        }" y2="${
          oy - 32 + i * 12
        }" stroke="${theme.line}" stroke-width="2" stroke-linecap="round" opacity="0.7"/>`
      ).join('')
    }</g>
${openBody}
${half(-9, -14, 0)}
${half(9, 12, 1)}
</g>`
  }
  return `<g class="env">
${body}
<path d="M${x},${y} L${cx},${flapTip} L${
    x + w
  },${y} Z" fill="${theme.flap}" stroke="${theme.paperEdge}" stroke-linejoin="round"/>
${kind === 'empty' ? '' : waxSeal(cx, flapTip, 27, seal, theme.waxLight, theme.waxDark, label)}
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

export function renderEnvelope(state: EnvelopeState, themeName: Theme, now = new Date()): string {
  const theme = THEMES[themeName] ?? THEMES.light
  const kind = envelopeKind(state, now)
  const text = copy(kind, state, now)
  const tx = 388
  const ctaWidth = Math.round(text.cta.length * 7.6 + 44)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-labelledby="t d">
<title id="t">${escapeXml(text.title)}</title>
<desc id="d">${
    escapeXml(`${text.lines.join(' ')} ${text.stats.filter(Boolean).join('. ')}.`)
  }</desc>
<style>
.title { font-family: ${FONT_SERIF}; font-size: 28px; font-weight: 700; fill: ${theme.title}; }
.line { font-family: ${FONT_SANS}; font-size: 15.5px; fill: ${theme.text}; }
.stats { font-family: ${FONT_MONO}; font-size: 12.5px; fill: ${theme.muted}; }
.cta { font-family: ${FONT_SANS}; font-size: 14px; font-weight: 600; fill: ${theme.pillText}; }
.seal-label { font-family: ${FONT_SERIF}; font-size: 14px; font-weight: 700; fill: #f7dcd2; opacity: 0.85; }
.seal { transform-box: fill-box; transform-origin: center; animation: breathe 3.6s ease-in-out infinite; }
.env { animation: settle 1s ease-out backwards; }
.sheet { animation: rise 1.2s 0.2s ease-out backwards; }
.copy { animation: fade 0.9s 0.2s ease-out backwards; }
@keyframes breathe { 50% { transform: scale(1.045); } }
@keyframes settle { from { opacity: 0; transform: translateY(6px); } }
@keyframes rise { from { transform: translateY(40px); } }
@keyframes fade { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; } }
</style>
<rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${
    HEIGHT - 1
  }" rx="16" fill="${theme.bg}" stroke="${theme.border}"/>
${envelope(kind, theme, kind === 'empty' ? null : state.headSeq)}
<g class="copy">
<text x="${tx}" y="78" class="title">${escapeXml(text.title)}</text>
<text x="${tx}" y="108" class="line">${escapeXml(text.lines[0])}</text>
<text x="${tx}" y="129" class="line">${escapeXml(text.lines[1])}</text>
<text x="${tx}" y="158" class="stats">${escapeXml(text.stats[0])}</text>
<text x="${tx}" y="177" class="stats">${escapeXml(text.stats[1])}</text>
<rect x="${tx}" y="194" width="${ctaWidth}" height="38" rx="19" fill="${theme.pill}"/>
<text x="${tx + 20}" y="218" class="cta">${escapeXml(text.cta)} →</text>
</g>
</svg>
`
}
