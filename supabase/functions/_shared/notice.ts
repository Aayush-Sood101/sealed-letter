// What a writer is told before they send. It depends on which screener is configured, so the
// page can never claim more privacy than the setup gives.
import type { Reason, ScreenerName } from './screen.ts'

export const HELPLINE =
  "If you are going through something hard, you can talk to someone now: Tele-MANAS, India's free mental health helpline, 24×7, on 14416 or 1-800-891-4416."

export function buildNotice(screener: ScreenerName, readsByOwner: number): string[] {
  const reads = `Letters I've read so far: ${readsByOwner}.`
  const check = screener === 'stub'
    ? 'Test mode: letters are checked by a stand-in, not a real screening service.'
    : 'Your letter is checked automatically for abuse and personal details before it is passed on.'
  const google = screener === 'gemini-free'
    ? "The check uses Google's Gemini on a free plan, so Google may keep what it checks and have people review it. Don't include anything that identifies you or anyone else."
    : screener === 'gemini-paid'
    ? "The check uses Google's Gemini on a paid plan; Google's terms say it doesn't use that data to improve its products. Still, don't include anything that identifies you or anyone else."
    : "Don't include anything that identifies you or anyone else."
  return [
    check,
    google,
    'Your letter is then encrypted and sealed until one stranger opens it. It is kept for 30 days in case they report it, then deleted.',
    `I never read letters unless one is reported, and every time I do it is counted here. ${reads}`,
  ]
}

const REASON_MESSAGES: Record<Reason, string> = {
  none: '',
  personal_details:
    'It looks like this letter contains details that could identify you or someone else. Please take them out.',
  abuse: "This letter can't be passed on. It reads as abusive.",
  harassment: "This letter can't be passed on. It reads as harassment.",
  hate: "This letter can't be passed on. It attacks a group of people.",
  sexual: "This letter can't be passed on. Sexual content isn't allowed here.",
  self_harm:
    "This letter wasn't passed on, because it sounds like you might be thinking of hurting yourself.",
  threat: "This letter can't be passed on. It reads as a threat.",
  spam: 'This reads like an advert. Letters here are for strangers, not promotion.',
  not_a_letter:
    "This doesn't read like a letter yet. Write something you'd want a stranger to find.",
}

export function reasonMessage(reason: Reason): string {
  return REASON_MESSAGES[reason]
}
