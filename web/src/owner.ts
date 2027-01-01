// The owner's desk at /desk. Everything here goes through the admin function, which only ever
// decrypts a letter that its reader reported, and logs each read before returning it.
import { ApiError, getConfig, owner } from './api'
import { supabase } from './supabase'
import { turnstileToken } from './turnstile'
import { $, shortDate } from './util'

type Report = {
  id: number
  seq: number
  reason: string
  createdAt: string
  status: 'open' | 'dismissed' | 'actioned'
  letterAvailable: boolean
  sealedAt: string
  openedAt: string | null
  timesRead: number
}

type Read = {
  seq: number
  text: string
  writerId: string | null
  screening: Record<string, unknown>
  sealedAt: string
  openedAt: string | null
  reportReason: string
}

const message = (text: string) => ($('#owner-message').textContent = text)

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  return node
}

function showSignIn() {
  $('#owner-panel').hidden = true
  const form = $<HTMLFormElement>('#owner-signin')
  form.hidden = false
  form.onsubmit = async (event) => {
    event.preventDefault()
    const email = $<HTMLInputElement>('#owner-email').value.trim()
    if (!email) return
    message('Sending…')
    try {
      const captchaToken = await turnstileToken($('#owner-captcha'))
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: `${location.origin}/desk`, shouldCreateUser: false, captchaToken },
      })
      message(error ? "That didn't work. Check the address and try again." : 'Check your email for a sign-in link.')
    } catch {
      message("Couldn't confirm you're a person. Please try again.")
    }
  }
}

async function act(action: string, extra: Record<string, unknown>, done: string) {
  try {
    await owner(action, extra)
    message(done)
  } catch (err) {
    message(err instanceof ApiError ? err.message : 'Something went wrong.')
  }
  await refresh()
}

function reportRow(report: Report): HTMLElement {
  const row = el('article', '', `report ${report.status}`)
  row.append(
    el('h3', `Letter #${report.seq} · ${report.status}`),
    el(
      'p',
      `Reported ${shortDate(report.createdAt)} · sealed ${shortDate(report.sealedAt)} · opened ${
        shortDate(report.openedAt)
      } · read ${report.timesRead} ${report.timesRead === 1 ? 'time' : 'times'}`,
      'sub',
    ),
    el('blockquote', report.reason),
  )
  const output = el('div', '', 'read-output')
  const actions = el('p', '', 'letter-actions')
  if (report.status !== 'dismissed' && report.letterAvailable) {
    const read = el('button', 'Read this letter (logged)', 'primary small')
    read.type = 'button'
    read.onclick = async () => {
      if (!confirm(`Reading letter #${report.seq} is logged and counted on the public page. Read it?`)) return
      try {
        const letter = await owner<Read>('read', { reportId: report.id })
        output.replaceChildren(
          el('p', `Writer session ${letter.writerId ?? 'deleted'} · screening ${String(letter.screening.verdict ?? '?')}`, 'sub'),
          el('div', letter.text, 'letter-text'),
        )
      } catch (err) {
        output.replaceChildren(el('p', err instanceof ApiError ? err.message : 'Could not read it.'))
      }
    }
    actions.append(read)
  }
  const button = (label: string, action: string, confirmText: string, done: string) => {
    const b = el('button', label, 'ghost small')
    b.type = 'button'
    b.onclick = () => {
      if (confirm(confirmText)) void act(action, { reportId: report.id }, done)
    }
    actions.append(b)
  }
  if (report.status === 'open') {
    button('Dismiss', 'dismiss', 'Dismiss this report? The letter will be deleted on its normal schedule.', 'Report dismissed.')
  }
  if (report.status !== 'dismissed') {
    button('Ban the writer', 'ban', "Block this letter's writer (session and network)?", 'Writer blocked.')
    if (report.letterAvailable) {
      button('Withdraw the letter', 'withdraw', 'Delete this letter\'s text now? Its seal stays in the chain.', 'Letter withdrawn.')
    }
  }
  row.append(actions, output)
  return row
}

async function refresh() {
  const [config, list] = await Promise.all([getConfig(), owner<{ reports: Report[] }>('list_reports')])
  $('#owner-stats').textContent = `${config.chainLength} letters in the chain · ${config.readsByOwner} read by you · screening: ${config.screener}${
    config.paused ? ' · paused' : ''
  }`
  const pause = $<HTMLButtonElement>('#owner-pause')
  pause.textContent = config.paused ? 'Reopen the desk' : 'Pause the desk'
  pause.onclick = () => void act('pause', { paused: !config.paused }, config.paused ? 'The desk is open.' : 'The desk is paused.')

  const seed = $<HTMLFormElement>('#owner-seed')
  seed.hidden = config.chainLength > 0
  seed.onsubmit = async (event) => {
    event.preventDefault()
    try {
      await owner('seed', { text: $<HTMLTextAreaElement>('#owner-seed-text').value })
      message('Letter #1 is sealed.')
      await refresh()
    } catch (err) {
      message(err instanceof ApiError ? err.message : 'Could not seal it.')
    }
  }

  const container = $('#owner-reports')
  container.replaceChildren(
    ...(list.reports.length ? list.reports.map(reportRow) : [el('p', 'No letters have been reported.', 'sub')]),
  )
}

export async function startOwnerDesk() {
  const { data } = await supabase.auth.getSession()
  if (!data.session || data.session.user.is_anonymous) return showSignIn()
  $('#owner-signout').onclick = async () => {
    await supabase.auth.signOut()
    location.reload()
  }
  try {
    const who = await owner<{ admin: boolean }>('whoami')
    if (!who.admin) {
      message("This account can't open the owner's desk.")
      return showSignIn()
    }
  } catch {
    message("Couldn't reach the desk.")
    return
  }
  $('#owner-signin').hidden = true
  $('#owner-panel').hidden = false
  await refresh()
}
