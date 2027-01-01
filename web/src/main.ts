import './style.css'
import { ApiError, type Config, getConfig, type Mine, reportLetter, sendLetter } from './api'
import { loadChain, onLinkChange, subscribeChain, verifyWholeChain } from './chain-view'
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

let config: Config | null = null

// ----- presence: "3 here · 1 writing" ------------------------------------------------------------

const presence = supabase.channel('desk', { config: { presence: { key: crypto.randomUUID() } } })

let presenceState: 'reading' | 'writing' = 'reading'
let idleTimer: number | undefined

function renderPresence() {
  const state = presence.presenceState<{ state: string }>()
  const people = Object.values(state)
  const writing = people.filter((metas) => metas.some((m) => m.state === 'writing')).length
  const here = people.length
  $('#presence').textContent = here <= 1
    ? 'Just you here right now'
    : `${here} here${writing ? ` · ${writing} writing` : ''}`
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

function myLetters(): Mine[] {
  return config?.mine ?? []
}

function renderStatus() {
  const status = $('#status')
  const desk = $('#desk')
  const send = $<HTMLButtonElement>('#send')
  const envelope = $('#envelope')
  status.replaceChildren()
  envelope.classList.toggle('empty', !config?.head)
  envelope.classList.toggle('resting', Boolean(config?.paused))
  $('#seal-num').textContent = config?.head ? `#${config.head.seq}` : ''

  const lines: string[] = []
  let canWrite = true
  if (!config) {
    lines.push("The desk can't be reached right now. Please try again in a moment.")
    canWrite = false
  } else if (config.paused) {
    lines.push('The desk is resting for now. The letter waiting for you is safe; please come back soon.')
    canWrite = false
  } else if (!config.head) {
    lines.push("The first letter hasn't been written yet. Come back soon.")
    canWrite = false
  }
  const wrote = myLetters().filter((m) => m.role === 'wrote')
  const latest = wrote[0]
  if (latest) {
    if (latest.status === 'sealed') {
      lines.push(`Your letter #${latest.seq} is sealed, waiting for the next stranger.`)
      if (config?.head?.seq === latest.seq) {
        lines.push("You can write again once someone has opened it.")
        canWrite = false
      }
    } else if (latest.status === 'opened') {
      lines.push(`Your letter #${latest.seq} was opened ${timeAgo(latest.openedAt)}. A stranger has it now.`)
    } else {
      lines.push(`Your letter #${latest.seq} was withdrawn after its reader reported it.`)
    }
  }
  for (const line of lines) {
    const p = document.createElement('p')
    p.textContent = line
    status.append(p)
  }
  status.hidden = lines.length === 0
  desk.classList.toggle('closed', !canWrite)
  send.disabled = !canWrite
  $<HTMLTextAreaElement>('#letter').disabled = !canWrite && !config?.paused
}

function renderConfig() {
  const count = $('#count')
  if (config) {
    const n = config.chainLength
    count.textContent = n === 0
      ? 'No letters have been passed on yet.'
      : `${n.toLocaleString('en-US')} ${n === 1 ? 'letter has' : 'letters have'} passed from hand to hand${
        config.head ? `. The last was sealed ${timeAgo(config.head.sealedAt)}.` : '.'
      }`
    const notice = $('#notice')
    notice.replaceChildren(
      ...config.notice.map((line) => {
        const li = document.createElement('li')
        li.textContent = line
        return li
      }),
    )
    $('#reads').textContent = config.readsByOwner === 0
      ? "Letters I've read: none. No letter has been reported yet."
      : `Letters I've read: ${config.readsByOwner}, all of them reported by their readers.`
  }
  renderStatus()
  updateChars()
}

async function refreshConfig() {
  try {
    config = await getConfig()
  } catch {
    config = null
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
  chars.textContent = n < min ? `${n} / ${min} characters to go` : `${n} / ${max}`
  chars.classList.toggle('over', n > max)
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

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  clearError()
  const text = textarea.value
  const n = charCount(text)
  const min = config?.minChars ?? 80
  const max = config?.maxChars ?? 1200
  if (n < min) return showError(`A letter needs at least ${min} characters. You have ${n}.`)
  if (n > max) return showError(`A letter can be at most ${max} characters. You have ${n}.`)

  const send = $<HTMLButtonElement>('#send')
  send.disabled = true
  send.textContent = 'Checking and sealing…'
  form.setAttribute('aria-busy', 'true')
  try {
    await ensureSession()
    const sent = await sendLetter(text, await turnstileToken($('#captcha')))
    clearDraft()
    textarea.value = ''
    rememberWrote(sent.yours.seq)
    if (sent.received.text) {
      keep({
        seq: sent.received.seq,
        sealedAt: sent.received.sealedAt,
        text: sent.received.text,
        receivedAt: new Date().toISOString(),
      })
    }
    await playOpening()
    await refreshConfig()
    if (!sent.received.text) {
      showError(`Letter #${sent.received.seq} was withdrawn before you arrived. Yours is sealed as #${sent.yours.seq}.`)
    }
    $('#received').scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
  } catch (err) {
    if (err instanceof ApiError) {
      showError(
        [err.message, typeof err.details.note === 'string' && err.details.note !== 'stub' ? err.details.note : '']
          .filter(Boolean)
          .join(' '),
        typeof err.details.helpline === 'string' ? err.details.helpline : undefined,
      )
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
    form.removeAttribute('aria-busy')
    send.textContent = 'Seal mine and open theirs'
    renderStatus()
    updateChars()
  }
})

async function playOpening() {
  if (prefersReducedMotion()) return
  const envelope = $('#envelope')
  envelope.scrollIntoView({ behavior: 'smooth', block: 'center' })
  await sleep(350)
  envelope.classList.remove('opening')
  void envelope.offsetWidth
  envelope.classList.add('opening')
  await sleep(1900)
  envelope.classList.remove('opening')
}

// ----- letters kept on this device ---------------------------------------------------------------

function reportable(seq: number): boolean {
  const server = myLetters().find((m) => m.seq === seq && m.role === 'received')
  return server ? server.reportable : false
}

function renderKept() {
  const letters = keptLetters()
  const container = $('#letters')
  const template = $<HTMLTemplateElement>('#letter-template')
  container.replaceChildren(...letters.map((letter) => {
    const node = template.content.firstElementChild!.cloneNode(true) as HTMLElement
    wireLetter(node, letter)
    return node
  }))
  $('#received').hidden = letters.length === 0
}

function wireLetter(node: HTMLElement, letter: Kept) {
  $('.letter-meta', node).textContent = `Letter #${letter.seq} · sealed ${shortDate(letter.sealedAt)} · opened by you ${
    shortDate(letter.receivedAt)
  }`
  // Letters are shown as plain text, never as HTML.
  $('.letter-text', node).textContent = letter.text
  $('.save', node).addEventListener('click', () => void saveLetterImage(letter))
  $('.forget', node).addEventListener('click', () => {
    if (!confirm('Forget this letter on this device? You won\'t be able to read it again.')) return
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
  result.textContent = 'Checking every seal…'
  try {
    result.textContent = await verifyWholeChain()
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
  startPresence()
  updateChars()
  renderKept()
  await Promise.all([refreshConfig(), loadChain().catch(() => undefined)])
  subscribeChain()
  setInterval(() => renderConfig(), 60_000)
}

void start()
