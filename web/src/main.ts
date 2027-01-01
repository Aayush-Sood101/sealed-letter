import './style.css'
import { ApiError, type Config, getConfig, type Mine, reportLetter, sendLetter } from './api'
import { loadChain, onLinkChange, subscribeChain, verifyWholeChain } from './chain-view'
import { BACKEND_READY, CAPTCHA_READY } from './env'
import { saveLetterImage } from './image'
import {
  clearDraft,
  forget,
  keep,
  keptLetters,
  type Kept,
  loadDraft,
  markReported,
  rememberWrote,
  saveDraft,
  wroteSeqs,
} from './keep'
import { supabase } from './supabase'
import { turnstileToken } from './turnstile'
import { $, charCount, prefersReducedMotion, shortDate, sleep, timeAgo } from './util'

const SEND_LABEL = 'Seal mine and open theirs'
// The letter section of the owner's GitHub profile README, where every seal shows up.
const PROFILE_URL = 'https://github.com/Aayush-Sood101#a-letter-is-waiting-for-you'
// A postmark's two lines: "1 JAN" and "2027".
function stampDate(iso: string | null | undefined): [string, string] {
  if (!iso) return ['', '']
  const date = new Date(iso)
  const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(date)
  return [dayMonth.toUpperCase(), String(date.getFullYear())]
}
const IDLE_NOTE = 'Your draft is saved on this device until you send it.'
let config: Config | null = null
let configFailed = false

// ----- presence: "3 here · 1 writing" ------------------------------------------------------------

const presence = supabase.channel('desk', { config: { presence: { key: crypto.randomUUID() } } })
let presenceState: 'reading' | 'writing' = 'reading'
let idleTimer: number | undefined

function renderPresence() {
  const people = Object.values(presence.presenceState<{ state: string }>())
  const writing = people.filter((metas) => metas.some((m) => m.state === 'writing')).length
  $('#presence').textContent = people.length <= 1
    ? 'Just you here'
    : `${people.length} here${writing ? ` · ${writing} writing` : ''}`
}

function setPresence(next: 'reading' | 'writing') {
  if (next === presenceState) return
  presenceState = next
  void presence.track({ state: next })
}

function startPresence() {
  presence
    .on('presence', { event: 'sync' }, renderPresence)
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') void presence.track({ state: presenceState })
    })
}

// ----- config, status and the envelope -----------------------------------------------------------

const myLetters = (): Mine[] => config?.mine ?? []

function renderStatus() {
  const status = $('#status')
  const desk = $('#desk')
  const send = $<HTMLButtonElement>('#send')
  const envelope = $('#envelope')
  envelope.classList.toggle('empty', !config?.head)
  envelope.classList.toggle('resting', Boolean(config?.paused))
  $('#seal-num').textContent = config?.head ? `No. ${config.head.seq}` : ''
  const [pmDay, pmYear] = stampDate(config?.head?.sealedAt)
  $('#postmark-date').textContent = pmDay
  $('#postmark-year').textContent = pmYear

  const lines: string[] = []
  let canWrite = true
  if (!BACKEND_READY || configFailed) {
    lines.push(
      BACKEND_READY
        ? "The desk can't be reached right now. Please try again in a moment."
        : 'The desk is being set up. Please come back soon.',
    )
    canWrite = false
  } else if (!config) {
    canWrite = false
  } else if (config.paused) {
    lines.push('The desk is resting for now. The letter waiting for you is safe; please come back soon.')
    canWrite = false
  } else if (!config.head) {
    lines.push("The first letter hasn't been written yet. Come back soon, and it will be waiting for you.")
    canWrite = false
  } else if (!CAPTCHA_READY) {
    lines.push('The desk opens very soon. You can read about how it works below.')
    canWrite = false
  }
  const latest = myLetters().find((m) => m.role === 'wrote')
  if (latest) {
    if (latest.status === 'sealed') {
      lines.push(`Your letter #${latest.seq} is sealed, waiting for the next stranger.`)
      if (config?.head?.seq === latest.seq) {
        lines.push('You can write again once someone has opened it.')
        canWrite = false
      }
    } else if (latest.status === 'opened') {
      lines.push(`Your letter #${latest.seq} was opened ${timeAgo(latest.openedAt)}. A stranger has it now.`)
    } else {
      lines.push(`Your letter #${latest.seq} was withdrawn after its reader reported it.`)
    }
  }
  status.replaceChildren(
    ...lines.map((line) => {
      const p = document.createElement('p')
      p.textContent = line
      return p
    }),
  )
  status.hidden = lines.length === 0
  desk.classList.toggle('closed', !canWrite)
  if (send.getAttribute('aria-busy') !== 'true') send.disabled = !canWrite
}

function renderConfig() {
  if (config) {
    const n = config.chainLength
    $('#count').textContent = n === 0
      ? 'No letters have been passed on yet.'
      : `${n.toLocaleString('en-US')} ${n === 1 ? 'letter has' : 'letters have'} passed from hand to hand${
        config.head ? `. The last was sealed ${timeAgo(config.head.sealedAt)}.` : '.'
      }`
    $('#stat-letters').textContent = n.toLocaleString('en-US')
    $('#stat-last').textContent = config.head ? timeAgo(config.head.sealedAt) : '–'
    $('#stat-reads').textContent = String(config.readsByOwner)
    $('#who-reads').textContent = String(config.readsByOwner)
    $('#eyebrow').textContent = config.paused
      ? 'The desk is resting'
      : config.head
      ? `Letter #${config.head.seq} is waiting`
      : 'The first letter is being written'
    $('#notice').replaceChildren(
      ...config.notice.map((line) => {
        const li = document.createElement('li')
        li.textContent = line
        return li
      }),
    )
    $('#reads').textContent = config.readsByOwner === 0
      ? "Letters I've read: none. No letter has been reported yet."
      : `Letters I've read: ${config.readsByOwner}, every one of them reported by its reader.`
  }
  renderStatus()
  updateChars()
}

async function refreshConfig() {
  try {
    config = await getConfig()
    configFailed = false
  } catch {
    config = null
    configFailed = true
  }
  renderConfig()
  renderKept()
}

// ----- writing -----------------------------------------------------------------------------------

const textarea = $<HTMLTextAreaElement>('#letter')
const form = $<HTMLFormElement>('#letter-form')

function updateChars() {
  const n = charCount(textarea.value)
  const min = config?.minChars ?? 80
  const max = config?.maxChars ?? 1200
  const chars = $('#chars')
  chars.textContent = n < min ? `${min - n} more characters to go` : `${n.toLocaleString('en-US')} / ${max.toLocaleString('en-US')}`
  chars.classList.toggle('over', n > max)
  const meter = $('.meter')
  meter.classList.toggle('ready', n >= min && n <= max)
  meter.classList.toggle('over', n > max)
  $('#meter-fill').style.width = `${Math.min(100, (n / max) * 100)}%`
  ;($('.meter-min') as HTMLElement).style.left = `${(min / max) * 100}%`
}

textarea.value = loadDraft()
textarea.addEventListener('input', () => {
  saveDraft(textarea.value)
  updateChars()
  setPresence('writing')
  window.clearTimeout(idleTimer)
  idleTimer = window.setTimeout(() => setPresence('reading'), 20_000)
})
textarea.addEventListener('blur', () => setPresence('reading'))

for (const chip of document.querySelectorAll<HTMLButtonElement>('.chip')) {
  chip.setAttribute('aria-pressed', 'false')
  chip.addEventListener('click', () => {
    const on = chip.getAttribute('aria-pressed') !== 'true'
    for (const c of document.querySelectorAll('.chip')) c.setAttribute('aria-pressed', 'false')
    chip.setAttribute('aria-pressed', String(on))
    $('#prompt').textContent = on
      ? chip.dataset.prompt ?? ''
      : 'What would you tell a stranger if you only had one chance?'
    textarea.focus()
  })
}

$('#sheet-date').textContent = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
}).format(new Date())

function showError(message: string, helpline?: string) {
  const error = $('#form-error')
  error.textContent = message
  error.hidden = false
  const help = $('#helpline')
  help.textContent = helpline ?? ''
  help.hidden = !helpline
}

function clearError() {
  $('#form-error').hidden = true
  $('#helpline').hidden = true
}

async function ensureSession() {
  const { data } = await supabase.auth.getSession()
  if (data.session) return
  const captchaToken = await turnstileToken($('#captcha'))
  const { error } = await supabase.auth.signInAnonymously({ options: { captchaToken } })
  if (error) throw new ApiError(error.status ?? 0, 'sign_in_failed', "Couldn't start a session. Please try again.")
}

function setBusy(busy: boolean) {
  const send = $<HTMLButtonElement>('#send')
  send.setAttribute('aria-busy', String(busy))
  send.disabled = busy
  $('.label', send).textContent = busy ? 'Checking and sealing…' : SEND_LABEL
  $('#send-note').textContent = busy
    ? 'Checking for abuse and personal details, then encrypting. This takes a few seconds.'
    : IDLE_NOTE
  if (busy) form.setAttribute('aria-busy', 'true')
  else form.removeAttribute('aria-busy')
}

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  clearError()
  const text = textarea.value
  const n = charCount(text)
  const min = config?.minChars ?? 80
  const max = config?.maxChars ?? 1200
  if (n < min) return showError(`A letter needs at least ${min} characters. You have ${n}.`)
  if (n > max) return showError(`A letter can be at most ${max} characters. You have ${n}.`)

  setBusy(true)
  try {
    await ensureSession()
    const sent = await sendLetter(text, await turnstileToken($('#captcha')))
    clearDraft()
    textarea.value = ''
    rememberWrote(sent.yours.seq)
    const received: Kept | null = sent.received.text
      ? {
        seq: sent.received.seq,
        sealedAt: sent.received.sealedAt,
        text: sent.received.text,
        receivedAt: new Date().toISOString(),
      }
      : null
    if (received) keep(received)
    await playOpening()
    await refreshConfig()
    openReveal(received, sent.received.seq, sent.yours.seq)
  } catch (err) {
    if (err instanceof ApiError) {
      const note = typeof err.details.note === 'string' && err.details.note !== 'stub' ? err.details.note : ''
      showError([err.message, note].filter(Boolean).join(' '), typeof err.details.helpline === 'string' ? err.details.helpline : undefined)
      if (['own_letter', 'limit_writer', 'paused', 'chain_empty'].includes(err.code)) await refreshConfig()
    } else {
      // Error name and message only; never the letter.
      console.warn('send failed:', (err as Error)?.name, (err as Error)?.message)
      showError(
        (err as Error)?.message === 'turnstile'
          ? "Couldn't confirm you're a person. Please try again."
          : 'Something went wrong on this page. Please try again.',
      )
    }
  } finally {
    setBusy(false)
    renderStatus()
    updateChars()
  }
})

async function playOpening() {
  if (prefersReducedMotion()) return
  const envelope = $('#envelope')
  envelope.scrollIntoView({ behavior: 'smooth', block: 'center' })
  await sleep(450)
  envelope.classList.remove('opening')
  void envelope.offsetWidth
  envelope.classList.add('opening')
  await sleep(2000)
  envelope.classList.remove('opening')
}

// ----- the reveal --------------------------------------------------------------------------------

const reveal = $<HTMLDialogElement>('#reveal')
let revealed: Kept | null = null

function fillLetterText(el: HTMLElement, text: string, stagger: boolean) {
  // Plain text only, never HTML. Paragraphs fade in one after another.
  el.replaceChildren(
    ...text.split(/\n/).map((line, i) => {
      const span = document.createElement('span')
      span.textContent = line || '\u00a0'
      if (stagger) span.style.animationDelay = `${0.45 + i * 0.12}s`
      return span
    }),
  )
}

function openReveal(letter: Kept | null, receivedSeq: number, yourSeq: number) {
  revealed = letter
  const note = `Yours is sealed as #${yourSeq}, waiting for the next visitor. Its seal is on Aayush's GitHub profile now.`
  const [openedDay, openedYear] = stampDate(new Date().toISOString())
  $('#reveal-stamp-date').textContent = openedDay
  $('#reveal-stamp-year').textContent = openedYear
  if (letter) {
    $('#reveal-eyebrow').textContent = 'Opened just now, for you alone'
    $('#reveal-title').textContent = 'A letter for you'
    $('#reveal-meta').textContent = `Letter #${letter.seq} · sealed ${shortDate(letter.sealedAt)}`
    fillLetterText($('#reveal-text'), letter.text, !prefersReducedMotion())
    $('#reveal-note').textContent = note
  } else {
    $('#reveal-eyebrow').textContent = 'Opened just now'
    $('#reveal-title').textContent = 'This one was withdrawn'
    $('#reveal-meta').textContent = `Letter #${receivedSeq}`
    fillLetterText($('#reveal-text'), 'Its reader reported it before you arrived, so its words were removed.', false)
    $('#reveal-note').textContent = note
  }
  $<HTMLButtonElement>('#reveal-save').hidden = !letter
  if (typeof reveal.showModal === 'function') reveal.showModal()
  else reveal.setAttribute('open', '')
}

$('#reveal-keep').addEventListener('click', () => {
  reveal.close()
  $('#received').scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
})
$<HTMLAnchorElement>('#reveal-profile').href = PROFILE_URL
$('#reveal-save').addEventListener('click', () => {
  if (revealed) void saveLetterImage(revealed)
})

// ----- letters kept on this device ---------------------------------------------------------------

function reportable(seq: number): boolean {
  const server = myLetters().find((m) => m.seq === seq && m.role === 'received')
  return server ? server.reportable : false
}

function renderKept() {
  const letters = keptLetters()
  const template = $<HTMLTemplateElement>('#letter-template')
  $('#letters').replaceChildren(
    ...letters.map((letter) => {
      const node = template.content.firstElementChild!.cloneNode(true) as HTMLElement
      wireLetter(node, letter)
      return node
    }),
  )
  $('#received').hidden = letters.length === 0
}

function wireLetter(node: HTMLElement, letter: Kept) {
  $('.letter-meta', node).textContent = `Letter #${letter.seq} · sealed ${shortDate(letter.sealedAt)} · opened ${
    shortDate(letter.receivedAt)
  }`
  // Letters are shown as plain text, never as HTML.
  $('.letter-text', node).textContent = letter.text
  $('.save', node).addEventListener('click', () => void saveLetterImage(letter))
  $('.forget', node).addEventListener('click', () => {
    if (!confirm("Forget this letter on this device? You won't be able to read it again.")) return
    forget(letter.seq)
    renderKept()
  })
  const open = $<HTMLButtonElement>('.report-open', node)
  const reportForm = $<HTMLFormElement>('.report-form', node)
  const status = $('.report-status', node)
  if (letter.reported || !reportable(letter.seq)) {
    open.hidden = true
    if (letter.reported) status.textContent = 'You reported this letter. I will read it and act on it.'
  }
  open.addEventListener('click', () => {
    reportForm.hidden = false
    open.hidden = true
    $<HTMLTextAreaElement>('textarea', reportForm).focus()
  })
  $('.report-cancel', node).addEventListener('click', () => {
    reportForm.hidden = true
    open.hidden = false
  })
  reportForm.addEventListener('submit', async (event) => {
    event.preventDefault()
    const reason = $<HTMLTextAreaElement>('textarea', reportForm).value.trim()
    if (!reason) return
    try {
      await reportLetter(letter.seq, reason)
      markReported(letter.seq)
      reportForm.hidden = true
      status.textContent = 'Reported. The letter is kept until I have read it and acted on it.'
    } catch (err) {
      status.textContent = err instanceof ApiError ? err.message : 'Could not send the report. Please try again.'
    }
  })
}

// ----- chain -------------------------------------------------------------------------------------

onLinkChange((link) => {
  const mine = new Set([...wroteSeqs(), ...myLetters().filter((m) => m.role === 'wrote').map((m) => m.seq)])
  if (config) {
    config.chainLength = Math.max(config.chainLength, link.seq)
    if (link.status === 'sealed' && (!config.head || link.seq >= config.head.seq)) {
      config.head = { seq: link.seq, sealedAt: link.sealed_at, hash: link.hash }
    }
  }
  if (mine.has(link.seq) && link.status === 'opened') {
    const entry = config?.mine?.find((m) => m.seq === link.seq)
    if (entry) {
      entry.status = 'opened'
      entry.openedAt = link.opened_at
    }
    const status = $('#status')
    status.classList.add('flash')
    setTimeout(() => status.classList.remove('flash'), 2400)
  }
  renderConfig()
})

$('#verify').addEventListener('click', async () => {
  const result = $('#verify-result')
  result.className = ''
  result.textContent = 'Checking every seal…'
  try {
    const check = await verifyWholeChain()
    result.textContent = check.text
    result.className = check.ok ? 'ok' : 'bad'
  } catch {
    result.textContent = "Couldn't download the chain. Please try again."
  }
})

// ----- start -------------------------------------------------------------------------------------

async function start() {
  if (location.pathname.replace(/\/+$/, '') === '/desk') {
    $('#public-view').hidden = true
    $('#owner-view').hidden = false
    document.title = "The owner's desk · The Sealed Letter"
    const { startOwnerDesk } = await import('./owner')
    await startOwnerDesk()
    return
  }
  updateChars()
  renderKept()
  if (!BACKEND_READY) {
    renderConfig()
    return
  }
  startPresence()
  await Promise.all([refreshConfig(), loadChain().catch(() => undefined)])
  subscribeChain()
  setInterval(() => renderConfig(), 60_000)
}

void start()
