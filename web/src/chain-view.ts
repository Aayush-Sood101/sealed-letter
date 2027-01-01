// The chain strip: one seal per letter, live over Realtime, verifiable in the browser.
import { type Link, verifyChain } from '../../supabase/functions/_shared/chain.ts'
import { supabase } from './supabase'
import { $, sealColor, shortDate } from './util'

export type PublicLink = Link & { opened_at: string | null; word_count: number; status: string }

const COLUMNS = 'seq,sealed_at,opened_at,word_count,status,content_digest,prev_hash,hash'
const SHOWN = 160
const links = new Map<number, PublicLink>()
const listeners = new Set<(link: PublicLink) => void>()

export function onLinkChange(fn: (link: PublicLink) => void) {
  listeners.add(fn)
}

function describe(l: PublicLink): string {
  const opened = l.status === 'withdrawn'
    ? 'withdrawn after a report'
    : l.opened_at
    ? `opened ${shortDate(l.opened_at)}`
    : 'still sealed'
  return `Letter #${l.seq} · sealed ${shortDate(l.sealed_at)} · ${opened} · ${l.word_count} words · hash ${l.hash.slice(0, 12)}…`
}

function render() {
  const list = $<HTMLOListElement>('#seals')
  const detail = $('#seal-detail')
  const newest = [...links.values()].sort((a, b) => b.seq - a.seq)
  const shown = newest.slice(0, SHOWN)
  list.replaceChildren(
    ...shown.map((l) => {
      const li = document.createElement('li')
      const button = document.createElement('button')
      button.type = 'button'
      button.className = `seal-dot ${l.status}`
      button.style.setProperty('--wax', l.status === 'withdrawn' ? 'hsl(30 6% 50%)' : sealColor(l.hash))
      button.setAttribute('aria-label', describe(l))
      button.title = describe(l)
      const show = () => (detail.textContent = describe(l))
      button.addEventListener('mouseenter', show)
      button.addEventListener('focus', show)
      button.addEventListener('click', show)
      li.append(button)
      return li
    }),
  )
  if (newest.length > SHOWN) {
    const li = document.createElement('li')
    li.className = 'more'
    li.textContent = `+${(newest.length - SHOWN).toLocaleString('en-US')} earlier`
    list.append(li)
  }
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
export async function verifyWholeChain(): Promise<string> {
  const all: PublicLink[] = []
  for (let from = 0; ; from += 1000) {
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
    if (result.length === 0) return 'The chain is empty so far.'
    return `All ${result.length.toLocaleString('en-US')} seals check out, back to letter #1. Head ${result.head?.slice(0, 7)}.`
  }
  const why = { hash: 'its hash is wrong', link: 'it doesn’t point at the letter before it', gap: 'a letter is missing before it' }[result.why]
  return `The chain breaks at letter #${result.brokenAt}: ${why}.`
}
