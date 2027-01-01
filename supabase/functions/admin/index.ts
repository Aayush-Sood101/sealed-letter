// POST /admin { action, ... } with the owner's session token.
//
// What the owner can do, and nothing more:
//   whoami        whether the caller is an admin (anyone may ask)
//   list_reports  reported letters: number, reason, dates. No text.
//   read          decrypt ONE reported letter. Logged before the text is returned; the count is
//                 public on the page. There is no way to read a letter nobody reported.
//   dismiss       close a report; the letter is deleted on its normal 30-day schedule
//   withdraw      delete a reported letter's text now; its link stays, marked withdrawn
//   ban           block the writer of a reported letter (session and network)
//   pause         stop or restart the desk
//   seed          write letter #1, screened like any other
import { HttpError, json, readJson, serve } from '../_shared/http.ts'
import { requireUser, rpc, RpcError } from '../_shared/db.ts'
import { getScreener, letterKey } from '../_shared/env.ts'
import { openText, sealText } from '../_shared/crypto.ts'
import { MAX_CHARS, MIN_CHARS, validateLetter } from '../_shared/validate.ts'
import { findPersonalDetails, PII_MESSAGES } from '../_shared/pii.ts'
import { reasonMessage } from '../_shared/notice.ts'

const REFUSALS: Record<string, [number, string]> = {
  not_admin: [403, 'Only the owner can do that.'],
  no_open_report: [404, 'There is no open report for that letter.'],
  letter_gone: [410, 'That letter has already been deleted.'],
  writer_gone: [410, "That letter's writer details have already been deleted."],
  chain_not_empty: [409, 'Letter #1 has already been written.'],
}

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  try {
    return await rpc<T>(name, args)
  } catch (err) {
    if (err instanceof RpcError && err.codeText in REFUSALS) {
      const [status, message] = REFUSALS[err.codeText]!
      throw new HttpError(status, err.codeText, message)
    }
    throw err
  }
}

function reportId(body: Record<string, unknown>): number {
  const id = Number(body.reportId)
  if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'bad_request', 'Which report?')
  return id
}

type Row = Record<string, unknown>

Deno.serve(serve('admin', async (req) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed', message: 'Use POST.' }, 405)
  const user = await requireUser(req)
  const body = await readJson(req)
  const action = String(body.action ?? '')
  const isAdmin = await rpc<boolean>('admin_check', { p_user: user.id })

  if (action === 'whoami') return json({ admin: isAdmin })
  if (!isAdmin) throw new HttpError(403, 'not_admin', 'Only the owner can do that.')
  const admin = { p_admin: user.id }

  switch (action) {
    case 'list_reports': {
      const rows = await call<Row[]>('admin_list_reports', admin)
      return json({
        reports: rows.map((r) => ({
          id: Number(r.id),
          seq: Number(r.seq),
          reason: r.reason,
          createdAt: r.created_at,
          status: r.status,
          letterAvailable: r.letter_available,
          sealedAt: r.sealed_at,
          openedAt: r.opened_at,
          timesRead: Number(r.times_read),
        })),
      })
    }
    case 'read': {
      const [row] = await call<Row[]>('admin_read', { ...admin, p_report_id: reportId(body) })
      if (!row) throw new HttpError(410, 'letter_gone', 'That letter has already been deleted.')
      const text = await openText(await letterKey(), {
        ciphertext: String(row.ciphertext),
        iv: String(row.iv),
      })
      console.log(`admin: read reported letter #${row.seq}`)
      return json({
        seq: Number(row.seq),
        text,
        writerId: row.writer_id,
        screening: row.screening,
        sealedAt: row.sealed_at,
        openedAt: row.opened_at,
        reportReason: row.report_reason,
      })
    }
    case 'dismiss':
      await call('admin_dismiss', { ...admin, p_report_id: reportId(body) })
      return json({ ok: true })
    case 'withdraw':
      await call('admin_withdraw', { ...admin, p_report_id: reportId(body) })
      return json({ ok: true })
    case 'ban':
      await call('admin_ban', { ...admin, p_report_id: reportId(body) })
      return json({ ok: true })
    case 'pause': {
      const paused = await call<boolean>('admin_set_paused', {
        ...admin,
        p_paused: body.paused === true,
      })
      return json({ paused })
    }
    case 'seed': {
      const letter = validateLetter(body.text)
      if (!letter.ok) {
        throw new HttpError(422, letter.code, `Letters are ${MIN_CHARS}–${MAX_CHARS} characters.`)
      }
      const pii = findPersonalDetails(letter.text)
      if (pii) throw new HttpError(422, 'revise', PII_MESSAGES[pii], { rule: pii })
      const screener = getScreener()
      let verdict
      try {
        verdict = await screener.screen(letter.text)
      } catch {
        throw new HttpError(
          503,
          'screening_unavailable',
          'Screening is unavailable. Try again shortly.',
        )
      }
      if (verdict.verdict !== 'pass') {
        throw new HttpError(422, verdict.verdict, reasonMessage(verdict.reason), {
          reason: verdict.reason,
          note: verdict.note,
        })
      }
      const sealed = await sealText(await letterKey(), letter.text)
      const seq = await call<number>('seed_genesis', {
        p_writer: user.id,
        p_ciphertext: sealed.ciphertext,
        p_iv: sealed.iv,
        p_words: letter.words,
        p_screening: { verdict: 'pass', screener: screener.name, at: new Date().toISOString() },
      })
      console.log('admin: sealed letter #1')
      return json({ seq: Number(seq) })
    }
    default:
      throw new HttpError(400, 'bad_request', 'Unknown action.')
  }
}))
