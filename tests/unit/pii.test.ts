import { assertEquals } from '@std/assert'
import { findPersonalDetails, PII_MESSAGES } from '../../supabase/functions/_shared/pii.ts'

const positives: Array<[string, string]> = [
  ['write to me at someone.name+tag@gmail.com sometime', 'email'],
  ['my mail is A.B@college.ac.in', 'email'],
  ['send it to priya99@okaxis please', 'upi'],
  ['pay 9876543210@ybl if you want', 'upi'],
  ['find me on insta @priya_writes', 'handle'],
  ['follow @coolguy.99 for more', 'handle'],
  ['see https://example.org/thing', 'link'],
  ['visit www.example.com today', 'link'],
  ['my site is priya.dev, check it', 'link'],
  ['call me on 9876543210', 'phone'],
  ['my number is +91 98765 43210', 'phone'],
  ['or 098765-43210 after six', 'phone'],
  ['reach me at +1 (415) 555-0123', 'phone'],
  ['my aadhaar 1234 5678 9012 lol', 'id_number'],
  ['card 4111 1111 1111 1111 expires soon', 'id_number'],
  ['PAN is ABCDE1234F by the way', 'pan'],
]

for (const [text, rule] of positives) {
  Deno.test(`flags ${rule}: ${text}`, () => {
    assertEquals(findPersonalDetails(text), rule)
  })
}

// Ordinary letters must pass. These are the kind of things people actually write.
const ordinary = [
  'I was 19 in 2019 and I thought I had it all figured out. It took me 3 years to learn otherwise.',
  'Class of 2027, scoring 9.5/10 in one semester and 6.1 in the next. Both were me.',
  'The train left at 5:30 pm and I missed it by 2 minutes, which was the best thing that happened.',
  'My first salary was ₹25,000 and I spent ₹2,000 of it on a dinner for my parents.',
  'Years like 2008, 2012, 2016, 2020 felt like chapters. This one feels like a new book.',
  'Dear stranger, if you are reading this at 3 a.m., please drink some water and sleep.',
  'I emailed my professor to say sorry. It felt good to say it, even late.',
  'Someone once told me: you are allowed to be a beginner. I think about it every week.',
  'It was 10-15 minutes of panic, then it passed. It always passes.',
  'I learnt Node.js and React in a summer, and forgot half by winter. That is fine.',
  'To whoever finds this: the e.g. and i.e. rules never made sense to me either.',
  'My grandmother in Palampur makes tea at 6 every morning. I miss that smell.',
  "Rahul, if you ever read this, I forgive you. (Just a first name, don't worry.)",
  'Room 204, second floor. That is where I cried before my first exam, and laughed after it.',
  'We were 4 friends; now we are 3 cities and 1 group chat.',
  'I counted: 1, 2, 3, 4, 5 deep breaths. Try it.',
]

for (const text of ordinary) {
  Deno.test(`does not flag: ${text.slice(0, 50)}`, () => {
    assertEquals(findPersonalDetails(text), null)
  })
}

Deno.test('every rule has a plain message', () => {
  for (const [, rule] of positives) {
    assertEquals(typeof PII_MESSAGES[rule as keyof typeof PII_MESSAGES], 'string')
  }
})
