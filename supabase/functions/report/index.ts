// POST /report { seq, reason } with a session token. Only the person who received a letter can
// report it, within 30 days. A report keeps the letter from being deleted until the owner acts,
// and is the only thing that lets the owner read it.
import { HttpError, json, readJson, serve } from '../_shared/http.ts'
import { requireUser, rpc, RpcError } from '../_shared/db.ts'

const REFUSALS: Record<string, [number, string]> = {
  reason_required: [422, 'Please say briefly what was wrong with the letter.'],
  reason_too_long: [422, 'Please keep the reason under 500 characters.'],
  not_your_letter: [403, 'Only the person who received a letter can report it.'],
  too_late: [410, 'This letter has already been deleted.'],
  already_reported: [409, 'This letter has already been reported.'],
}

Deno.serve(serve('report', async (req) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed', message: 'Use POST.' }, 405)
  const user = await requireUser(req)
  const body = await readJson(req)
  const seq = Number(body.seq)
  if (!Number.isInteger(seq) || seq < 1) {
    throw new HttpError(400, 'bad_request', 'Which letter is this about?')
  }
  try {
    await rpc<number>('open_report', {
      p_reporter: user.id,
      p_seq: seq,
      p_reason: String(body.reason ?? ''),
    })
  } catch (err) {
    if (err instanceof RpcError && err.codeText in REFUSALS) {
      const [status, message] = REFUSALS[err.codeText]!
      throw new HttpError(status, err.codeText, message)
    }
    throw err
  }
  console.log(`report: letter #${seq} reported`)
  return json({ ok: true })
}))
