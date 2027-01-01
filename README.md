<div align="center">

# The Sealed Letter

**A stranger left a letter for you. To open it, write one for someone you'll never meet.**

[**Open the desk →**](https://the-sealed-letter.vercel.app)

[![CI](https://github.com/Aayush-Sood101/sealed-letter/actions/workflows/ci.yml/badge.svg)](https://github.com/Aayush-Sood101/sealed-letter/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-6b7280)](LICENSE)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%C2%B7%20Edge%20Functions-3ECF8E?logo=supabase&logoColor=white)
![Deno](https://img.shields.io/badge/Deno-2-000000?logo=deno&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-static-000000?logo=vercel&logoColor=white)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.jpg">
  <img src="docs/hero-light.jpg" alt="The Sealed Letter home page: the heading 'A stranger left a letter for you.' beside an air-mail envelope with a red stamp and a postmark" width="100%">
</picture>

<sub>Screenshots from a local preview with sample letters.</sub>

</div>

The Sealed Letter is an anonymous letter swap. One letter is always waiting, sealed. When you write a letter, the waiting one opens for you and nobody else, and yours takes its place for the next visitor. Nobody signs up, and nobody can reply.

Everyone else sees only a public chain of seals: how many letters have been passed on, when each was sealed, and a hash that ties each one to the one before it.

## Contents

- [How it works](#how-it-works)
- [Architecture](#architecture)
- [Passing a letter, step by step](#passing-a-letter-step-by-step)
- [Privacy model](#privacy-model)
  - [Guarantees and where they're enforced](#guarantees-and-where-theyre-enforced)
  - [Where the words exist](#where-the-words-exist)
  - [Who can see what](#who-can-see-what)
  - [Locks between a browser and a letter](#locks-between-a-browser-and-a-letter)
  - [The life of a letter](#the-life-of-a-letter)
  - [Reports and the owner](#reports-and-the-owner)
  - [What this doesn't protect against](#what-this-doesnt-protect-against)
- [The chain](#the-chain)
- [Abuse prevention and limits](#abuse-prevention-and-limits)
- [The envelope on my GitHub profile](#the-envelope-on-my-github-profile)
- [Project structure](#project-structure)
- [Running it locally](#running-it-locally)
- [Tests](#tests)
- [Deploying your own](#deploying-your-own)

## How it works

1. **Write.** Write to a stranger: 80 to 1,200 characters, no names, contact details or links. Your draft stays in your browser until you send it.
2. **Seal.** Your letter is checked for personal details and abuse, encrypted, and sealed as the newest link in the chain.
3. **Open.** In the same step, the letter that was waiting opens for you alone. The page keeps it on your device, and the server deletes its copy 30 days later.

At any moment exactly one letter is sealed: the newest one. Every new letter opens the one before it, so each letter has exactly one reader.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/reveal-dark.jpg">
  <img src="docs/reveal-light.jpg" alt="A typed letter opening in a dialog titled 'A letter for you', with an OPENED postmark, signed 'a stranger', and Keep it, Save as image and Find it on his profile buttons" width="100%">
</picture>

## Architecture

Nodes in red can hold a letter's readable text. Blue holds only ciphertext. Green is public and never contains text.

```mermaid
flowchart TB
  classDef plain fill:#fde8e8,stroke:#b42318,color:#1f1f1f
  classDef sealed fill:#e5edff,stroke:#1d4ed8,color:#1f1f1f
  classDef public fill:#e6f4ea,stroke:#15803d,color:#1f1f1f
  classDef ext fill:#f4f4f5,stroke:#71717a,color:#1f1f1f

  subgraph Clients["Clients"]
    direction LR
    vercel["Vercel<br/>static page, strict CSP"]:::ext
    visitor["Visitor's browser<br/>page, draft, received letters"]:::plain
    owner["Owner's browser<br/>/desk"]:::plain
    profile["GitHub profile README"]:::ext
  end

  subgraph Supabase["Supabase, ap-south-1"]
    direction TB
    subgraph Services["Auth, APIs and Edge Functions"]
      direction LR
      auth["Auth<br/>anonymous sessions"]:::ext
      api["Data API<br/>chain_links only"]:::public
      realtime["Realtime<br/>new seals, who's here"]:::public
      fLetter["letter"]:::plain
      fReport["report"]:::ext
      fAdmin["admin"]:::plain
      fEnvelope["envelope"]:::public
    end
    subgraph Postgres
      direction LR
      chain["public.chain_links<br/>numbers, times, hashes"]:::public
      private[("private schema<br/>ciphertext, reports, read log")]:::sealed
      cron["pg_cron<br/>scheduled deletion"]:::ext
    end
  end

  subgraph Outside["Outside services"]
    direction LR
    turnstile["Cloudflare Turnstile"]:::ext
    gemini["Google Gemini<br/>abuse screening"]:::plain
  end

  vercel --> visitor
  visitor -->|sign in| auth
  visitor -->|read the chain| api
  visitor -->|subscribe| realtime
  visitor -->|letter text| fLetter
  visitor -->|report| fReport
  owner -->|reported letters| fAdmin
  profile -->|image| fEnvelope
  api --> chain
  realtime -.->|new links| chain
  fLetter -->|ciphertext| private
  fReport --> private
  fAdmin -->|logged read| private
  fEnvelope -->|counts, latest seals| chain
  cron -->|deletes| private
  fLetter --> turnstile
  fLetter -->|letter text| gemini
```

| Part | Runs on | What it does |
| --- | --- | --- |
| [Page](web/) | Vercel, in the visitor's browser | Writing desk, opening animation, live chain, chain check, reports. Letters are rendered as plain text only. |
| [`letter`](supabase/functions/letter/index.ts) | Supabase Edge Functions | Public config (`GET`) and the swap (`POST`): checks, screening, encryption, passing, decryption of the one letter you receive. |
| [`report`](supabase/functions/report/index.ts) | Supabase Edge Functions | Lets the one reader of a letter report it within 30 days. |
| [`admin`](supabase/functions/admin/index.ts) | Supabase Edge Functions | The owner's tools: list reports, read a reported letter (logged), dismiss, withdraw, ban, pause, write letter #1. |
| [`envelope`](supabase/functions/envelope/index.ts) | Supabase Edge Functions | The live SVG envelope for my GitHub profile. Public numbers only. |
| [Schema](supabase/migrations/20270101000000_sealed_letter.sql) | Supabase Postgres | One public table for the chain. Everything else lives in a `private` schema that no browser role can reach. |
| [Housekeeping](supabase/migrations/20270101000100_housekeeping.sql) | pg_cron | Deletes letter text and identifiers on schedule. |

## Passing a letter, step by step

```mermaid
sequenceDiagram
  autonumber
  actor W as Writer's browser
  participant A as Supabase Auth
  participant F as letter function
  participant T as Turnstile
  participant G as Gemini
  participant DB as Postgres
  participant R as Realtime
  actor E as Everyone else

  W->>A: sign in anonymously with a captcha token
  A-->>W: session token. No email, no name.
  W->>F: POST text, captcha token, session
  F->>F: length and personal-detail checks, in code
  F->>T: verify the captcha token
  F->>F: HMAC-SHA256 the IP with IP_SALT, then drop the IP
  F->>DB: letter_precheck(session, IP hash)
  DB-->>F: ok, or a refusal such as a daily limit
  F->>G: screen the text
  G-->>F: pass, revise or refuse
  Note over F,G: No answer means no letter. Screening fails closed.
  F->>F: encrypt with AES-256-GCM, LETTER_KEY and a random nonce
  F->>DB: pass_letter(session, IP hash, ciphertext, nonce, word count)
  Note over DB: One transaction with the head row locked:<br/>open the waiting letter for this writer,<br/>seal the new one, add its link to the chain.
  DB-->>F: the waiting letter's ciphertext
  F->>F: decrypt it
  F-->>W: the letter that was waiting
  W->>W: keep it in localStorage
  DB-->>R: the new chain link, with no text
  R-->>E: a new seal appears on every open page
```

If any step refuses, nothing about the letter is stored. Because `pass_letter` locks the head of the chain, two people writing at the same moment are served one after the other and get different letters. The integration tests send [five letters at once](tests/integration/letter.test.ts) to check this.

## Privacy model

### Guarantees and where they're enforced

| Guarantee | How | Code | Tests |
| --- | --- | --- | --- |
| Letters are encrypted at rest | AES-256-GCM with a random 12-byte nonce. The key (`LETTER_KEY`) is a function secret and is never stored in the database. | [crypto.ts](supabase/functions/_shared/crypto.ts) | "the database holds only ciphertext and a verdict" |
| Each letter has exactly one reader | `pass_letter` locks the head row, opens it for one session and records that session as its reader. You can't receive your own letter. | [migration](supabase/migrations/20270101000000_sealed_letter.sql) | "five writers at once each get a different letter", "nobody receives their own letter" |
| Browsers can't reach private data | The `private` schema isn't exposed by the Data API, browser roles have no grants on it, RLS is on with no policies, and every function that touches it runs only as `service_role`. | [migration](supabase/migrations/20270101000000_sealed_letter.sql) | "anon cannot reach the private schema", "signed-in users cannot read reports", "no private table is published to Realtime" |
| The owner can read reported letters only | `admin_read` requires an open report and writes to the read log in the same transaction before returning anything. | [admin](supabase/functions/admin/index.ts) | "the owner cannot read a letter without a report", "the read is logged", "a dismissed report no longer unlocks the letter" |
| Every owner read is public | The page shows the size of the read log, and the log can't be written to or deleted from a browser. | [public_stats](supabase/migrations/20270101000000_sealed_letter.sql) | "the public count goes up", "signed-in users cannot read the audit log" |
| Letters are deleted after 30 days | A daily job clears the text, the writer's session ID, the IP hash and the reader's session ID 30 days after opening, unless a report is open. | [housekeeping](supabase/migrations/20270101000100_housekeeping.sql) | "a purged letter keeps no text and no identifiers", "a held letter is not purged" |
| IP addresses aren't stored | Only an HMAC-SHA256 of the address (IPv6 grouped by /64), keyed with `IP_SALT`, which isn't in the database. | [ip.ts](supabase/functions/_shared/ip.ts) | |
| Letter text is never logged | Functions log short codes only, such as `letter: passed #12, opened #11`. | [letter](supabase/functions/letter/index.ts) | |
| Sent-back letters aren't kept | Refused, self-harm and unscreenable letters are rejected before anything is written. | [letter](supabase/functions/letter/index.ts) | "refused, self-harm and unscreenable letters are not stored" |
| No accounts | Writers get an anonymous Supabase session on their device. Sessions are deleted after 90 days. | [housekeeping](supabase/migrations/20270101000100_housekeeping.sql) | |

Quoted tests are in [`supabase/tests`](supabase/tests) (pgTAP) and [`tests/integration`](tests/integration) (Deno), and all of them run in [CI](.github/workflows/ci.yml).

### Where the words exist

Red marks the places a letter's readable text can exist, each for a limited time. The database (blue) only ever holds ciphertext, and the public chain (green) holds only a digest of that ciphertext. Dotted lines carry no text.

```mermaid
flowchart LR
  classDef plain fill:#fde8e8,stroke:#b42318,color:#1f1f1f
  classDef sealed fill:#e5edff,stroke:#1d4ed8,color:#1f1f1f
  classDef public fill:#e6f4ea,stroke:#15803d,color:#1f1f1f

  writer["Writer's browser<br/>the draft, until it's sent"]:::plain
  fn["letter function<br/>in memory, one request"]:::plain
  gemini["Gemini<br/>one screening call"]:::plain
  db[("private.letters<br/>ciphertext, deleted<br/>30 days after opening")]:::sealed
  reader["Next writer's browser<br/>its one reader"]:::plain
  chain["chain_links<br/>number, time,<br/>word count, digest"]:::public
  owner["Owner's browser<br/>only if reported,<br/>every read logged"]:::plain

  writer -->|text| fn
  fn -->|text| gemini
  fn -->|encrypted| db
  db -->|decrypted once| reader
  db -.->|sha256 of the ciphertext| chain
  db -.->|report, then a logged read| owner
```

### Who can see what

| Who | Letter text | Who wrote it | IP address |
| --- | --- | --- | --- |
| **The next writer** | Yes, once. It's kept on their device. | No | No |
| **Other visitors** | No. They see a seal, a date and a word count. | No | No |
| **Me, the owner** | Only letters their reader reported. Every read is logged and the count is public. | A reported letter's random session ID, so I can block it | No. Only a keyed hash. |
| **Google (Gemini)** | Yes, once, to screen it. On the free plan Google may keep the text and have people review it. | No. The request comes from the server. | No |
| **Cloudflare (Turnstile)** | No | No | Yes. The captcha runs in your browser. |
| **Supabase and Vercel (hosting)** | Supabase stores ciphertext. Text passes through its function servers in memory. | Session IDs, as stored data | In their own request logs, under their own policies |
| **Someone with a database dump** | No. The key isn't in the database. | Random session IDs only | No. The hash key isn't in the database. |

### Locks between a browser and a letter

Any one of these locks stops a browser from reading a letter. The dotted lines show what would happen if a lock were misconfigured: the next one still holds. The Edge Functions are the only way in, and each step only returns what it's meant to.

```mermaid
flowchart TB
  classDef plain fill:#fde8e8,stroke:#b42318,color:#1f1f1f
  classDef sealed fill:#e5edff,stroke:#1d4ed8,color:#1f1f1f
  classDef lock fill:#fff7e6,stroke:#b45309,color:#1f1f1f
  classDef ext fill:#f4f4f5,stroke:#71717a,color:#1f1f1f

  subgraph Browser["A browser, with the public key or its own session"]
    direction TB
    b["Asks for private.letters"]:::ext
    l1["Lock 1: the private schema<br/>isn't exposed by the Data API"]:::lock
    l2["Lock 2: browser roles have<br/>no grants on it"]:::lock
    l3["Lock 3: RLS is on,<br/>with no policies"]:::lock
    l4["Lock 4: rows are AES-256-GCM,<br/>the key isn't in the database"]:::lock
    bytes["Still unreadable"]:::sealed
    b --> l1
    l1 -.->|even if it were| l2
    l2 -.->|even if one were granted| l3
    l3 -.->|even if a policy were added| l4
    l4 -.-> bytes
  end

  subgraph Server["The Edge Functions"]
    direction TB
    f["Hold the service_role key<br/>and LETTER_KEY"]:::ext
    rpc["Call SECURITY DEFINER functions<br/>that each re-check the caller"]:::lock
    one["Get back only what that step allows:<br/>one letter for its one reader,<br/>or one reported letter, logged"]:::plain
    f --> rpc --> one
  end
```

The database functions that touch letters (`pass_letter`, `open_report`, `admin_read` and the rest) are `SECURITY DEFINER` and executable only by `service_role`, whose key exists only inside the Edge Functions.

### The life of a letter

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft: Draft, in the writer's browser only
  Draft --> SentBack: fails a check
  SentBack: Sent back, nothing stored
  SentBack --> [*]
  Draft --> Sealed: passes every check
  Sealed: Sealed, ciphertext waiting at the head
  Sealed --> Opened: the next writer arrives
  Opened: Opened, decrypted once for one reader
  Opened --> Held: its reader reports it
  Held: Held, kept until the owner acts
  Held --> Opened: report dismissed
  Held --> Withdrawn: owner withdraws it
  Withdrawn: Withdrawn, text deleted at once
  Opened --> Purged: 30 days after opening
  Withdrawn --> Purged: 30 days after opening
  Purged: Purged, text and identifiers erased
  Purged --> [*]: its link stays in the chain
```

What is kept, and for how long:

| Data | Where | Kept |
| --- | --- | --- |
| Your draft | Your browser | Until you send it or clear it |
| Letters you received | Your browser | Until you forget them or clear the site's data |
| Letter text, as ciphertext | `private.letters` | While sealed, then 30 days after it's opened. Longer only while a report is open. |
| Writer's session ID, IP hash, reader's session ID | `private.letters` | The same as the text |
| Screening result | `private.letters` | The verdict and screener name only, never text |
| Anonymous sessions | Supabase Auth | 90 days |
| Attempt counter (IP hash and time) | `private.attempts` | 1 day |
| Reports (reason and reporter's session ID) | `private.reports` | Kept as the moderation record |
| Owner read log | `private.admin_reads` | Kept. It's the source of the public count. |
| Chain links | `public.chain_links` | Permanent, with no text |

### Reports and the owner

Reporting is the only way a letter's text can reach me.

```mermaid
sequenceDiagram
  actor R as Reader
  participant RF as report function
  participant DB as Postgres
  participant AF as admin function
  actor O as Owner at /desk
  participant LF as letter function
  actor P as Anyone

  R->>RF: report this letter, with a reason
  RF->>DB: open_report(reader, letter, reason)
  Note over DB: Only the session that opened it,<br/>within 30 days. The letter is held<br/>so it isn't deleted yet.
  O->>AF: list reports
  AF->>DB: admin_list_reports
  DB-->>AF: numbers, reasons and dates. No text.
  O->>AF: read one reported letter
  AF->>DB: admin_read(owner, report)
  Note over DB: Checks the caller is in private.admins<br/>and the report is open, then writes<br/>private.admin_reads before returning.
  DB-->>AF: ciphertext
  AF-->>O: the letter's text
  O->>AF: dismiss, withdraw or block the writer
  P->>LF: GET /letter
  LF->>DB: public_stats
  DB-->>LF: count of private.admin_reads
  LF-->>P: "Letters I've read: N"
```

The owner signs in at `/desk` with an emailed link and a captcha, and the account has to be listed in `private.admins`. Any other account is told "Only the owner can do that." Dismissing a report puts the letter back on its normal 30-day schedule and locks its text again.

### What this doesn't protect against

- **You have to trust the deployed code.** I control the Supabase project and its secrets. Nothing technical stops a project owner from deploying different code that reads every letter. What you can check is that this code is public, the read count is public, and the chain can't be rewritten without it showing.
- **Gemini's free plan.** Google may keep what it screens and have people review it. Don't write anything that identifies you or anyone else.
- **The pattern checks aren't complete.** They catch emails, phone numbers, UPI IDs, @handles, links, PAN numbers and long ID numbers. They won't catch "I'm the only dentist on Mall Road".
- **Your reader keeps your letter.** Once it's opened it's on their device. They can screenshot it or share it.
- **Your device.** Received letters are stored unencrypted in the browser. Anyone using the same browser profile can read them.
- **Anonymous sessions are weak identity.** Clearing site data gives you a new session. The per-network limits still apply.

## The chain

Every letter adds one public link:

```
hash = sha256_hex( prev_hash ":" seq ":" sealed_at ":" content_digest )
content_digest = sha256_hex( nonce "." ciphertext )
```

`sealed_at` is written as an ISO-8601 UTC timestamp with milliseconds (`2027-01-01T08:00:00.123Z`), and letter #1 links to 64 zeros. The digest covers the exact ciphertext that's stored, without revealing it. Changing, inserting or removing any letter changes every hash after it, so anyone who saved an earlier head hash would see it. Withdrawn and purged letters keep their links, so the chain still checks out after their text is gone.

```mermaid
flowchart LR
  classDef link fill:#fbf6ec,stroke:#9f1d20,color:#1f1f1f
  zero["64 zeros"] -->|prev_hash| L1
  L1["<b>Letter 1</b><br/>sealed_at, digest<br/>hash 1"]:::link -->|prev_hash| L2
  L2["<b>Letter 2</b><br/>sealed_at, digest<br/>hash 2"]:::link -->|prev_hash| L3
  L3["<b>Letter 3</b><br/>sealed_at, digest<br/>hash 3"]:::link -->|prev_hash| L4
  L4["<b>Letter 4</b><br/>sealed, waiting<br/>hash 4 = head"]:::link
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/chain-dark.jpg">
  <img src="docs/chain-light.jpg" alt="The chain as a row of coloured seals, one per letter, above a register of the latest letters with their numbers, dates, statuses, word counts and hashes" width="100%">
</picture>

### Verify it yourself

The page's **Check the whole chain** button recomputes every hash in your browser with [the same code](supabase/functions/_shared/chain.ts) the server uses. You can also do it from a terminal. The table is public, and the key below is the site's publishable key.

```sh
curl 'https://idwckeqabwfoebvkqorn.supabase.co/rest/v1/chain_links?select=*&order=seq' \
  -H 'apikey: sb_publishable_ryVyw5SfU7m4pFXop6MeJw_Q5F330g1'
```

Or check every link with Node 18+ or Deno (save as `verify.mjs`, then run `node verify.mjs` or `deno run -N verify.mjs`):

```js
const base = 'https://idwckeqabwfoebvkqorn.supabase.co/rest/v1/chain_links?select=seq,sealed_at,content_digest,prev_hash,hash&order=seq'
const headers = { apikey: 'sb_publishable_ryVyw5SfU7m4pFXop6MeJw_Q5F330g1' }
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
const sha256 = async (text) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))

const links = []
for (let offset = 0; ; offset += 1000) {
  const page = await (await fetch(`${base}&limit=1000&offset=${offset}`, { headers })).json()
  links.push(...page)
  if (page.length < 1000) break
}
let prev = '0'.repeat(64)
for (const [i, link] of links.entries()) {
  const sealedAt = new Date(link.sealed_at).toISOString()
  const expected = await sha256(`${prev}:${link.seq}:${sealedAt}:${link.content_digest}`)
  if (link.seq !== i + 1 || link.prev_hash !== prev || link.hash !== expected) {
    throw new Error(`The chain breaks at letter ${link.seq}`)
  }
  prev = link.hash
}
console.log(`${links.length} links check out. Head: ${prev}`)
```

## Abuse prevention and limits

| Check | Rule | Where |
| --- | --- | --- |
| Captcha | Cloudflare Turnstile on every anonymous sign-in and every letter | [turnstile.ts](supabase/functions/_shared/turnstile.ts), [config.jsonc](supabase/config.jsonc) |
| Length | 80 to 1,200 characters | [validate.ts](supabase/functions/_shared/validate.ts) |
| Personal details | Emails, phone numbers, UPI IDs, @handles, links, PAN numbers and long ID numbers are sent back. Only the rule's name is reported, never the match. | [pii.ts](supabase/functions/_shared/pii.ts) |
| Abuse screening | Gemini checks for harassment, hate, sexual content, threats, self-harm and spam. If it can't answer, no letter is passed. Writers of self-harm letters are shown the Tele-MANAS helpline. | [screen.ts](supabase/functions/_shared/screen.ts) |
| Per session | 1 letter per 24 hours | `private.settings` |
| Per network | 3 letters per 24 hours and 10 attempts per hour. A network is an IPv4 address or an IPv6 /64. | `private.settings` |
| Anonymous sign-ins | 30 per hour per IP | [config.jsonc](supabase/config.jsonc) |
| Your own letter | You can't receive it. Come back once someone has opened it. | `pass_letter` |
| Blocking | The owner can block the session and network behind a reported letter. | `admin_ban` |
| Pause | The owner can stop the desk. | `admin_set_paused` |

The client IP comes from Cloudflare's `cf-connecting-ip` header. `X-Forwarded-For` is ignored in production because it can be spoofed.

## The envelope on my GitHub profile

The [`envelope`](supabase/functions/envelope/index.ts) function draws a live SVG from public chain data only: the waiting letter's number, how many letters have been passed on, when the last one was sealed, and a row of the latest 20 seals. Each seal's colour comes from its hash through [the same function](supabase/functions/_shared/seal.ts) the page uses, so after writing a letter you can find your seal on the profile in the colour you saw on the desk. No letter text is involved. It's served with `no-cache`, and GitHub's image proxy fetches a fresh copy on every page view.

<a href="https://the-sealed-letter.vercel.app">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://idwckeqabwfoebvkqorn.supabase.co/functions/v1/envelope?theme=dark">
    <img src="https://idwckeqabwfoebvkqorn.supabase.co/functions/v1/envelope?theme=light" alt="A live envelope showing the letter that's waiting" width="480">
  </picture>
</a>

```html
<a href="https://the-sealed-letter.vercel.app">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://idwckeqabwfoebvkqorn.supabase.co/functions/v1/envelope?theme=dark">
    <img src="https://idwckeqabwfoebvkqorn.supabase.co/functions/v1/envelope?theme=light" alt="A letter is waiting" width="480">
  </picture>
</a>
```

## Project structure

```
supabase/
  migrations/             schema, access rules, the swap, owner tools, scheduled deletion
  functions/
    letter/               GET config, POST the swap
    report/               the reader reports a letter
    admin/                the owner's tools
    envelope/             live SVG for the profile README, with the latest seals
    _shared/              validation, personal-detail patterns, crypto, chain, IP hashing,
                          screening, captcha, notice text, HTTP and CORS, SVG, seal colours
  tests/                  pgTAP: access rules, chain, reports, housekeeping
  config.jsonc            local stack, plus production overrides for `config push`
tests/
  unit/                   Deno unit tests for _shared
  integration/            the functions end to end against a local stack
  e2e/seed.ts             resets the chain and writes letter #1 for the browser tests
web/
  index.html, src/        the page and the owner desk
  e2e/                    Playwright: two browsers passing letters, layout
  vercel.json             build settings and the Content-Security-Policy
docs/                     screenshots for this README
```

## Running it locally

You need Docker, the [Supabase CLI](https://supabase.com/docs/guides/local-development), Deno 2 and Node 22. The [CI workflow](.github/workflows/ci.yml) runs exactly these steps and is the reference if anything here drifts.

```sh
# 1. Throwaway secrets for the local functions. Turnstile's test secret always passes.
cat > supabase/functions/.env <<EOF
LETTER_KEY=$(openssl rand -base64 32)
IP_SALT=$(openssl rand -hex 32)
SCREENER=stub
TURNSTILE_SECRET=1x0000000000000000000000000000000AA
ALLOWED_ORIGINS=http://localhost:5173
EOF

# 2. Start Postgres, Auth, Realtime and the functions.
supabase start

# 3. Run the page against it. `supabase status` prints the publishable key.
cd web && npm ci
VITE_SUPABASE_URL=http://127.0.0.1:54321 \
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key> \
VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA \
npm run dev
```

The `stub` screener passes ordinary letters without calling Gemini, so local letters never leave your machine.

## Tests

| Layer | Tool | What it covers | Command |
| --- | --- | --- | --- |
| Database | pgTAP | Access rules for every role, chain hashing, the swap, reports, owner reads and the read log, scheduled deletion | `supabase test db` |
| Logic | Deno | Validation, personal-detail patterns, encryption, chain hashing, screening, captcha, the envelope SVG | `deno task test` |
| Functions | Deno, against the local stack | The whole letter flow: limits, concurrency, refusals, reports, owner tools, the envelope | `deno task test:integration` |
| Browser | Playwright | Two browsers passing letters with the chain updating live, reporting, the chain check, HTML injection, layout on desktop and mobile | `npx playwright test` in `web/` |

`deno task test:integration` and the browser tests read `supabase/functions/.env.test`. See the CI workflow for how it's generated.

## Deploying your own

1. **Supabase.** Create a project, then link it and push the schema:
   ```sh
   supabase link --project-ref <ref>
   supabase db push
   ```
2. **Secrets.** Set each one with `read -s` (zsh syntax) so it stays out of your shell history:
   ```sh
   read -s "V?LETTER_KEY (openssl rand -base64 32): "; echo; supabase secrets set LETTER_KEY="$V"; unset V
   ```
   | Secret | Purpose |
   | --- | --- |
   | `LETTER_KEY` | 32-byte AES key, base64. Back it up: without it, stored letters can't be opened. |
   | `IP_SALT` | HMAC key for hashing IPs |
   | `TURNSTILE_SECRET` | Cloudflare Turnstile secret, used by the functions and by Auth's captcha |
   | `SCREENER` | `gemini-free`, `gemini-paid` or `stub` |
   | `GEMINI_API_KEY`, `GEMINI_MODEL` | Screening. The model defaults to `gemini-2.5-flash`. |
   | `ALLOWED_ORIGINS` | Comma-separated origins allowed by CORS |
   | `TRUST_FORWARDED_FOR` | Tests only. Never set it in production. |
3. **Functions and auth settings.**
   ```sh
   supabase functions deploy letter report admin envelope --use-api
   # config push reads TURNSTILE_SECRET from the environment for Auth's captcha
   read -s "TURNSTILE_SECRET?Turnstile secret: "; echo; export TURNSTILE_SECRET
   supabase config push   # anonymous sign-ins, captcha, site URL
   unset TURNSTILE_SECRET
   ```
   Update `remotes.production` in [`supabase/config.jsonc`](supabase/config.jsonc) with your project ID and URL first.
4. **Vercel.** Import the repo with the root directory set to `web/`, and set `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` and `VITE_TURNSTILE_SITE_KEY`. These are public values built into the page. Update `connect-src` in [`web/vercel.json`](web/vercel.json) to your Supabase host.
5. **The owner.** Create your user in Supabase Auth, add its ID to `private.admins`, then sign in at `/desk` and write letter #1:
   ```sql
   insert into private.admins (user_id) values ('<your auth user id>');
   ```

## License

[MIT](LICENSE)
