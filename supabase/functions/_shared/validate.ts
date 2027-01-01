// Cleans up and checks a letter before anything else looks at it.

export const MIN_CHARS = 80
export const MAX_CHARS = 1200

export type Validation =
  | { ok: true; text: string; chars: number; words: number }
  | { ok: false; code: 'too_short' | 'too_long'; chars: number }

// Control characters, zero-width characters and bidirectional overrides (which can hide or
// reorder text), except tab and newline. Matching control characters is the point here.
// deno-lint-ignore no-control-regex
const INVISIBLE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g

export function normalizeLetter(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
}

// Counts characters as people see them (code points), so emoji and Devanagari aren't penalised.
export function charCount(text: string): number {
  return [...text].length
}

export function wordCount(text: string): number {
  const words = text.trim().split(/\s+/u).filter(Boolean)
  return words.length
}

export function validateLetter(raw: unknown): Validation {
  const text = normalizeLetter(raw)
  const chars = charCount(text)
  if (chars < MIN_CHARS) return { ok: false, code: 'too_short', chars }
  if (chars > MAX_CHARS) return { ok: false, code: 'too_long', chars }
  return { ok: true, text, chars, words: wordCount(text) }
}
