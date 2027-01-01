import { assertEquals } from '@std/assert'
import {
  charCount,
  MAX_CHARS,
  MIN_CHARS,
  normalizeLetter,
  validateLetter,
  wordCount,
} from '../../supabase/functions/_shared/validate.ts'

Deno.test('normalizeLetter trims, unifies newlines and strips hidden characters', () => {
  assertEquals(normalizeLetter('  hi\r\nthere\u200b\u202e  '), 'hi\nthere')
  assertEquals(normalizeLetter('a\n\n\n\n\n\nb'), 'a\n\n\nb')
  assertEquals(normalizeLetter('tab\tkept'), 'tab\tkept')
  assertEquals(normalizeLetter(null), '')
})

Deno.test('characters are counted as people see them', () => {
  assertEquals(charCount('नमस्ते'), [...'नमस्ते'].length)
  assertEquals(charCount('😀😀'), 2)
})

Deno.test('word count', () => {
  assertEquals(wordCount('one  two\nthree'), 3)
  assertEquals(wordCount(''), 0)
})

Deno.test('length limits are inclusive', () => {
  assertEquals(validateLetter('a'.repeat(MIN_CHARS - 1)), {
    ok: false,
    code: 'too_short',
    chars: MIN_CHARS - 1,
  })
  assertEquals(validateLetter('a'.repeat(MIN_CHARS)).ok, true)
  assertEquals(validateLetter('a'.repeat(MAX_CHARS)).ok, true)
  assertEquals(validateLetter('a'.repeat(MAX_CHARS + 1)), {
    ok: false,
    code: 'too_long',
    chars: MAX_CHARS + 1,
  })
})

Deno.test('hidden characters do not count towards the minimum', () => {
  const padded = 'a'.repeat(MIN_CHARS - 1) + '\u200b'.repeat(50)
  assertEquals(validateLetter(padded).ok, false)
})
