// The chain: one seal per letter, oldest to newest, live over Realtime and verifiable in the browser.
import { type Link, verifyChain } from '../../supabase/functions/_shared/chain.ts'
import { supabase } from './supabase'
import { $, sealColor, shortDate } from './util'

export type PublicLink = Link & { opened_at: string | null; word_count: number; status: string }

const COLUMNS = 'seq,sealed_at,opened_at,word_count,status,content_digest,prev_hash,hash'
const SHOWN = 160
const REGISTER_ROWS = 8
const links = new Map<number, PublicLink>()
const listeners = new Set<(link: PublicLink) => void>()

export function onLinkChange(fn: (link: PublicLink) => void) {
  listeners.add(fn)
}

function describe(l: PublicLink): string {
  const state = l.status === 'withdrawn'
    ? 'withdrawn after a report'
    : l.opened_at
    ? `opened ${shortDate(l.opened_at)}`
    : 'sealed, waiting for the next writer'
  return `Letter #${l.seq} · sealed ${shortDate(l.sealed_at)} · ${state} · ${l.word_count} words · hash ${
    l.hash.slice(0, 12)
  }…`
}

function render() {
  const list = $<HTMLOListElement>('#seals')
  const detail = $('#seal-detail')
  const thread = $('#thread')
  const all = [...links.values()].sort((a, b) => a.seq - b.seq)
  const shown = all.slice(-SHOWN)
  const items: HTMLElement[] = []
  if (all.length > shown.length) {
    const li = document.createElement('li')
    li.className = 'more'
    li.textContent = `${(all.length - shown.length).toLocaleString('en-US')} earlier`
    items.push(li)
  }
  shown.forEach((l, i) => {
    const li = document.createElement('li')
    if (i === 0) li.dataset.label = `#${l.seq}`
    if (i === shown.length - 1 && shown.length > 1) li.dataset.label = l.status === 'sealed' ? 'waiting' : `#${l.seq}`
    const button = document.createElement('button')
    button.type = 'button'
    button.className = `seal-dot ${l.status}`
    button.style.setProperty('--wax', sealColor(l.hash))
    button.setAttribute('aria-label', describe(l))
    const show = () => (detail.textContent = describe(l))
    button.addEventListener('mouseenter', show)
    button.addEventListener('focus', show)
    button.addEventListener('click', show)
    li.append(button)
    items.push(li)
  })
  list.replaceChildren(...items)
  if (all.length === 0) detail.textContent = 'No seals yet. The first letter is being written.'
  thread.scrollLeft = thread.scrollWidth
  renderRegister(all)
}

const STATUS_WORD: Record<string, string> = { sealed: 'waiting', opened: 'opened', withdrawn: 'withdrawn' }

// The register: the latest links as a ledger, newest first. Public columns only.
function renderRegister(all: PublicLink[]) {
  const body = $('#register')
  const cell = (text: string, className = '') => {
    const td = document.createElement('td')
    td.textContent = text
    if (className) td.className = className
    return td
  }
  if (all.length === 0) {
    const tr = document.createElement('tr')
    tr.className = 'empty-row'
    const td = cell('Nothing sealed yet.')
    td.colSpan = 5
    tr.append(td)
    body.replaceChildren(tr)
    return
  }
  body.replaceChildren(
    ...all.slice(-REGISTER_ROWS).reverse().map((l) => {
      const tr = document.createElement('tr')
      tr.className = l.status
      const seq = cell('')
      const dot = document.createElement('span')
      dot.className = 'reg-seal'
      dot.style.setProperty('--wax', sealColor(l.hash))
      seq.append(dot, `#${l.seq}`)
      tr.append(
        seq,
        cell(shortDate(l.sealed_at)),
        cell(STATUS_WORD[l.status] ?? l.status, 'reg-status'),
        cell(String(l.word_count)),
        cell(`${l.hash.slice(0, 12)}…`),
      )
      return tr
    }),
  )
}

export async function loadChain(): Promise<void> {
  const { data, error } = await supabase
    .from('chain_links')
    .select(COLUMNS)
    .order('seq', { ascending: false })
    .limit(SHOWN + 1)
  if (error) throw error
  for (const l of (data ?? []) as PublicLink[]) links.set(l.seq, l)
  render()
}

export function subscribeChain() {
  supabase
    .channel('chain')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'chain_links' }, (payload) => {
      const l = payload.new as PublicLink | undefined
      if (!l || typeof l.seq !== 'number') return
      links.set(l.seq, l)
      render()
      for (const fn of listeners) fn(l)
    })
    .subscribe()
}

// Downloads every link (1,000 at a time) and checks each hash and each link in the browser.
export async function verifyWholeChain(): Promise<{ ok: boolean; text: string }> {
  const all: PublicLink[] = []
  for (let from = 0;; from += 1000) {
    const { data, error } = await supabase
      .from('chain_links')
      .select(COLUMNS)
      .order('seq', { ascending: true })
      .range(from, from + 999)
    if (error) throw error
    all.push(...((data ?? []) as PublicLink[]))
    if (!data || data.length < 1000) break
  }
  const result = await verifyChain(all)
  if (result.ok) {
    if (result.length === 0) return { ok: true, text: 'The chain is empty so far.' }
    return {
      ok: true,
      text: `All ${result.length.toLocaleString('en-US')} seals check out, back to letter #1. Head ${
        result.head?.slice(0, 7)
      }.`,
    }
  }
  const why = {
    hash: 'its hash is wrong',
    link: 'it doesn’t point at the letter before it',
    gap: 'a letter is missing before it',
  }[result.why]
  return { ok: false, text: `The chain breaks at letter #${result.brokenAt}: ${why}.` }
}
