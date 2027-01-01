// Pattern checks for personal details. They run on the server before the letter goes anywhere
// else, and report only which rule matched, never the matching text.

export type PiiRule =
  | 'email'
  | 'upi'
  | 'handle'
  | 'link'
  | 'phone'
  | 'id_number'
  | 'pan'

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/i
// UPI IDs look like an email without a dot in the domain: name@okaxis, 98xxxxxx10@ybl.
const UPI = /(?<![\w.@-])[A-Z0-9._-]{2,}@[A-Z]{2,}(?![\w.@-])/i
const HANDLE = /(?<![\w@.])@[A-Z0-9_](?:[A-Z0-9_.]{1,29})/i
const URL = /\b(?:https?:\/\/|www\.)\S+/i
const BARE_DOMAIN =
  /(?<![@\w.-])[A-Z0-9-]{2,}(?:\.[A-Z0-9-]{2,})*\.(?:com|in|org|net|io|me|co|dev|app|xyz|info|gg|ly|tv|ai|so|site|link|page|bio|to|us|uk)(?:\/\S*)?(?![\w-])/i
// PAN: five capitals, four digits, one capital. Case-sensitive on purpose.
const PAN = /(?<![A-Za-z0-9])[A-Z]{5}[0-9]{4}[A-Z](?![A-Za-z0-9])/
// Runs of digits joined by single spaces, hyphens, dots or brackets, optionally starting with +.
const DIGIT_RUN = /\+?\(?\d[\d\s().-]*\d/g

function digitRuns(text: string): string[] {
  const runs: string[] = []
  for (const match of text.matchAll(DIGIT_RUN)) {
    // Split where the separator is more than one character (e.g. ", " or "  "), so a list of
    // years or prices isn't read as one long number.
    for (const part of match[0].split(/\s{2,}|[.-]{2,}/)) runs.push(part)
  }
  return runs
}

function numberRule(text: string): PiiRule | null {
  for (const run of digitRuns(text)) {
    const digits = run.replace(/\D/g, '')
    if (digits.length === 12 && /^\d{4}[\s-]?\d{4}[\s-]?\d{4}$/.test(run.trim())) return 'id_number'
    if (digits.length >= 10 && digits.length <= 15) return 'phone'
    if (digits.length > 15) return 'id_number'
  }
  return null
}

// Returns the first rule the text breaks, or null.
export function findPersonalDetails(text: string): PiiRule | null {
  if (EMAIL.test(text)) return 'email'
  if (UPI.test(text)) return 'upi'
  if (URL.test(text) || BARE_DOMAIN.test(text)) return 'link'
  if (HANDLE.test(text)) return 'handle'
  if (PAN.test(text)) return 'pan'
  return numberRule(text)
}

export const PII_MESSAGES: Record<PiiRule, string> = {
  email: 'Please take out the email address.',
  upi: 'Please take out the UPI ID.',
  handle: 'Please take out the @handle.',
  link: 'Please take out the link. Letters are words only.',
  phone: 'Please take out the phone number.',
  id_number: 'Please take out the long number. It looks like an ID or account number.',
  pan: 'Please take out the PAN number.',
}
