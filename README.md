# The Sealed Letter

**[the-sealed-letter.vercel.app](https://the-sealed-letter.vercel.app)**

A stranger left a letter for you. To open it, you write one for the next visitor, someone you'll never meet. Their letter opens for you alone, and yours waits, sealed, for whoever comes next.

Everyone else sees only how many letters have passed from hand to hand, and an unbroken chain of seals going back to the first one.

## Privacy, in plain words

- **One reader.** A letter's text is encrypted (AES-256-GCM) before it's stored, and it's shown to exactly one person: the visitor who writes the next letter. It's never written to logs.
- **Screened first.** Before it's passed on, every letter is checked for personal details (by [patterns in this repo](supabase/functions/_shared/pii.ts)) and for abuse (by Google's Gemini API). On Gemini's free plan Google may keep what it checks and have people review it, so don't write anything that identifies you or anyone else. A letter that's sent back isn't stored.
- **Deleted after 30 days.** A letter is kept for 30 days after it's opened, in case its reader reports it. Then its text and its writer's session are deleted by [a scheduled job](supabase/migrations/20270101000100_housekeeping.sql). Its seal stays in the chain.
- **The owner reads reported letters only.** I can decrypt a letter only after its reader reports it, through [one function](supabase/functions/admin/index.ts) that logs the read first. The page shows how many letters I've read. No other path to letter text exists, and [the database tests](supabase/tests/01_chain.test.sql) check that.
- **No sign-up.** Writing creates an anonymous session on your device. Your IP address is never stored; a keyed hash of it is, for rate limits.

## Checking the chain yourself

Each link's hash is `sha256(previous_hash ":" number ":" sealed_at ":" content_digest)`, where `sealed_at` is an ISO-8601 UTC timestamp with milliseconds and letter #1 links to 64 zeros. The table is public:

```sh
curl 'https://idwckeqabwfoebvkqorn.supabase.co/rest/v1/chain_links?select=*&order=seq' \
  -H 'apikey: sb_publishable_ryVyw5SfU7m4pFXop6MeJw_Q5F330g1'
```

The page's **Check the whole chain** button recomputes every hash in your browser with [the same code](supabase/functions/_shared/chain.ts).

## How it's built

- **Database:** Supabase Postgres. The public chain is one table; letters, reports and the read log live in a schema no browser role can reach. Passing a letter is one locked transaction, so two people writing at once get different letters. See [the migration](supabase/migrations/20270101000000_sealed_letter.sql).
- **Functions:** Supabase Edge Functions (Deno): [`letter`](supabase/functions/letter/index.ts), [`report`](supabase/functions/report/index.ts), [`admin`](supabase/functions/admin/index.ts) and [`envelope`](supabase/functions/envelope/index.ts), the live image on my GitHub profile.
- **Page:** Vite and TypeScript on Vercel, with Supabase Realtime for the live chain and the "N here" count, and Cloudflare Turnstile against bots.
- **Tests:** pgTAP for the database, Deno for the logic and the functions end to end, and Playwright for two browsers passing letters. All of them run in [CI](.github/workflows/ci.yml) against a local Supabase stack.

## License

MIT
