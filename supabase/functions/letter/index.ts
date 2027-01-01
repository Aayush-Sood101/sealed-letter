// GET  /letter  public config for the page (notice, limits, chain length, your own letters)
// POST /letter  { text, turnstileToken } with a session token: passes your letter on and returns
//               the one that was waiting for you.
//
// Letter text is never logged. Only codes are.
import { HttpError, json, readJson, serve } from '../_shared/http.ts'
import { optionalUser, requireUser, rpc, RpcError } from '../_shared/db.ts'
import {
  getScreener,
  ipSalt,
  letterKey,
  trustForwardedFor,
  turnstileSecret,
} from '../_shared/env.ts'
import { clientIp, ipHash } from '../_shared/ip.ts'
import { MAX_CHARS, MIN_CHARS, validateLetter } from '../_shared/validate.ts'
import { findPersonalDetails, PII_MESSAGES } from '../_shared/pii.ts'
import { ScreeningUnavailable } from '../_shared/screen.ts'
import { buildNotice, HELPLINE, reasonMessage } from '../_shared/notice.ts'
import { openText, sealText } from '../_shared/crypto.ts'
import { verifyTurnstile } from '../_shared/turnstile.ts'

type Stats = {
  paused: boolean
  reads_by_owner: number
  chain_length: number
  head_seq: number | null
  head_sealed_at: string | null
  head_hash: string | null
  last_opened_at: string | null
}

type Mine = {
  seq: number
  role: 'wrote' | 'received'
  status: string
  sealed_at: string
  opened_at: string | null
  reportable: boolean
}

type Passed = {
  received_seq: number
  received_ciphertext: string | null
  received_iv: string | null
  received_sealed_at: string
  new_seq: number
}

const REFUSALS: Record<string, [number, string]> = {
  paused: [423, 'The desk is resting for now. Please come back a little later.'],
  chain_empty: [409, "The first letter hasn't been written yet. Please come back soon."],
  blocked: [403, "Letters from this session or network can't be passed on here."],
  limit_attempts: [429, 'Too many tries from your network in the last hour. Please wait a while.'],
  own_letter: [409, "Your letter is still waiting for someone. Come back once it's been opened."],
  limit_writer: [429, "You've already passed a letter on today. Come back tomorrow."],
  limit_ip: [429, 'Enough letters have been written from your network today. Come back tomorrow.'],
  writer_required: [401, 'Your session has expired. Please reload the page.'],
}

function refusal(code: string): HttpError {
  const [status, message] = REFUSALS[code] ?? [500, 'Something went wrong on our side.']
  return new HttpError(status, code in REFUSALS ? code : 'internal', message)
}

async function config(req: Request): Promise<Response> {
  const [stats] = await rpc<Stats[]>('public_stats', {})
  const user = await optionalUser(req)
  const mine = user ? await rpc<Mine[]>('my_letters', { p_user: user.id }) : null
  const screener = getScreener()
  return json({
    notice: buildNotice(screener.name, Number(stats?.reads_by_owner ?? 0)),
    screener: screener.name,
    minChars: MIN_CHARS,
    maxChars: MAX_CHARS,
    paused: stats?.paused ?? false,
    readsByOwner: Number(stats?.reads_by_owner ?? 0),
    chainLength: Number(stats?.chain_length ?? 0),
    head: stats?.head_seq
      ? { seq: Number(stats.head_seq), sealedAt: stats.head_sealed_at, hash: stats.head_hash }
      : null,
    lastOpenedAt: stats?.last_opened_at ?? null,
    mine: mine?.map((m) => ({
      seq: Number(m.seq),
      role: m.role,
      status: m.status,
      sealedAt: m.sealed_at,
      openedAt: m.opened_at,
      reportable: m.reportable,
    })) ?? null,
  })
}

async function write(req: Request): Promise<Response> {
  const user = await requireUser(req)
  const body = await readJson(req)

  // Cheap, local checks first, so a typo doesn't use up a captcha or a screening attempt.
  const letter = validateLetter(body.text)
  if (!letter.ok) {
    throw new HttpError(
      422,
      letter.code,
      letter.code === 'too_short'
        ? `A letter needs at least ${MIN_CHARS} characters. You have ${letter.chars}.`
        : `A letter can be at most ${MAX_CHARS} characters. You have ${letter.chars}.`,
      { chars: letter.chars },
    )
  }
  const pii = findPersonalDetails(letter.text)
  if (pii) throw new HttpError(422, 'revise', PII_MESSAGES[pii], { rule: pii })

  const ip = clientIp(req, { trustForwardedFor: trustForwardedFor() })
  if (!await verifyTurnstile(body.turnstileToken, turnstileSecret(), ip)) {
    throw new HttpError(
      403,
      'captcha_failed',
      "We couldn't confirm you're a person. Please try again.",
    )
  }
  const ipKey = await ipHash(ip, ipSalt())

  const pre = await rpc<string>('letter_precheck', { p_writer: user.id, p_ip_hash: ipKey })
  if (pre !== 'ok') throw refusal(pre)

  const screener = getScreener()
  let verdict
  try {
    verdict = await screener.screen(letter.text)
  } catch (err) {
    console.error(
      `letter: screening unavailable (${
        err instanceof ScreeningUnavailable ? err.message : 'error'
      })`,
    )
    throw new HttpError(
      503,
      'screening_unavailable',
      "Letters can't be checked right now, so none are being passed on. Your draft is saved on this device. Please try again in a few minutes.",
    )
  }
  if (verdict.verdict !== 'pass') {
    console.log(`letter: ${verdict.verdict} (${verdict.reason})`)
    throw new HttpError(422, verdict.verdict, reasonMessage(verdict.reason), {
      reason: verdict.reason,
      note: verdict.note,
      ...(verdict.reason === 'self_harm' ? { helpline: HELPLINE } : {}),
    })
  }

  const key = await letterKey()
  const sealed = await sealText(key, letter.text)
  let passed: Passed | undefined
  try {
    const rows = await rpc<Passed[]>('pass_letter', {
      p_writer: user.id,
      p_ip_hash: ipKey,
      p_ciphertext: sealed.ciphertext,
      p_iv: sealed.iv,
      p_words: letter.words,
      p_screening: { verdict: 'pass', screener: screener.name, at: new Date().toISOString() },
    })
    passed = rows[0]
  } catch (err) {
    if (err instanceof RpcError && err.codeText in REFUSALS) throw refusal(err.codeText)
    throw err
  }
  if (!passed) throw new Error('pass_letter returned nothing')

  const text = passed.received_ciphertext && passed.received_iv
    ? await openText(key, { ciphertext: passed.received_ciphertext, iv: passed.received_iv })
    : null
  console.log(`letter: passed #${passed.new_seq}, opened #${passed.received_seq}`)
  return json({
    received: {
      seq: Number(passed.received_seq),
      sealedAt: passed.received_sealed_at,
      text,
      withdrawn: text === null,
    },
    yours: { seq: Number(passed.new_seq) },
  })
}

Deno.serve(serve('letter', (req) => {
  if (req.method === 'GET') return config(req)
  if (req.method === 'POST') return write(req)
  return Promise.resolve(json({ error: 'method_not_allowed', message: 'Use GET or POST.' }, 405))
}))
