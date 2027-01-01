// GET /envelope?theme=light|dark  The live envelope image for the GitHub profile README.
// Public, no session needed. Shows only public chain data (numbers, times, hashes, statuses),
// including a row of the latest seals. Never cached, so it stays current.
import { db, rpc } from '../_shared/db.ts'
import {
  type EnvelopeState,
  renderEnvelope,
  ROW_SEALS,
  type SealLink,
  type Theme,
} from '../_shared/svg.ts'

type Stats = {
  paused: boolean
  chain_length: number
  head_seq: number | null
  head_sealed_at: string | null
  head_hash: string | null
  last_opened_at: string | null
}

const HEADERS = {
  'Content-Type': 'image/svg+xml; charset=utf-8',
  'Cache-Control': 'no-cache, max-age=0, must-revalidate',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
  'X-Content-Type-Options': 'nosniff',
  'Access-Control-Allow-Origin': '*',
}

Deno.serve(async (req) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return new Response('Use GET.', { status: 405, headers: { Allow: 'GET, HEAD' } })
  }
  const theme: Theme = new URL(req.url).searchParams.get('theme') === 'dark' ? 'dark' : 'light'
  let state: EnvelopeState
  try {
    const [[s], recent] = await Promise.all([
      rpc<Stats[]>('public_stats', {}),
      db()
        .from('chain_links')
        .select('seq,hash,status')
        .order('seq', { ascending: false })
        .limit(ROW_SEALS),
    ])
    if (recent.error) throw recent.error
    state = {
      paused: s?.paused ?? false,
      chainLength: Number(s?.chain_length ?? 0),
      headSeq: s?.head_seq ? Number(s.head_seq) : null,
      headHash: s?.head_hash ?? null,
      headSealedAt: s?.head_sealed_at ?? null,
      lastOpenedAt: s?.last_opened_at ?? null,
      links: ((recent.data ?? []) as SealLink[]).map((l) => ({ ...l, seq: Number(l.seq) })),
    }
  } catch {
    // Never show a broken image on the profile: fall back to a resting envelope.
    console.error('envelope: stats unavailable')
    state = {
      paused: true,
      chainLength: 0,
      headSeq: null,
      headHash: null,
      headSealedAt: null,
      lastOpenedAt: null,
    }
  }
  const body = req.method === 'HEAD' ? null : renderEnvelope(state, theme)
  return new Response(body, { status: 200, headers: HEADERS })
})
