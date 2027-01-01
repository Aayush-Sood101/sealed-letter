// What this device remembers. Received letters stay here only; nothing is sent back.

export type Kept = {
  seq: number
  sealedAt: string
  text: string
  receivedAt: string
  reported?: boolean
}

const RECEIVED = 'sealed-letter:received'
const DRAFT = 'sealed-letter:draft'
const WROTE = 'sealed-letter:wrote'

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // storage full or disabled: the letter is still on screen
  }
}

export const keptLetters = (): Kept[] =>
  read<Kept[]>(RECEIVED, []).filter((k) => k && typeof k.text === 'string').sort((a, b) => b.seq - a.seq)

export function keep(letter: Kept) {
  write(RECEIVED, [letter, ...keptLetters().filter((k) => k.seq !== letter.seq)].slice(0, 20))
}

export function forget(seq: number) {
  write(RECEIVED, keptLetters().filter((k) => k.seq !== seq))
}

export function markReported(seq: number) {
  write(RECEIVED, keptLetters().map((k) => (k.seq === seq ? { ...k, reported: true } : k)))
}

export const loadDraft = (): string => read<string>(DRAFT, '')
export const saveDraft = (text: string) => write(DRAFT, text)
export const clearDraft = () => localStorage.removeItem(DRAFT)

export const wroteSeqs = (): number[] => read<number[]>(WROTE, [])
export const rememberWrote = (seq: number) => write(WROTE, [seq, ...wroteSeqs().filter((s) => s !== seq)].slice(0, 20))
