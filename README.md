# The Sealed Letter

A stranger left a letter for you. To open it, you write one for the next visitor, someone you'll never meet. Their letter opens for you alone, and yours waits, sealed, for whoever comes next.

Everyone else sees only how many letters have passed from hand to hand, and an unbroken chain of seals going back to the first one.

**Status:** being built. The privacy model below is what the code enforces; this README will link to each piece as it lands.

## Privacy, in plain words

- A letter's text is encrypted before it's stored, and it's shown to exactly one person: the visitor who writes the next letter.
- Before it's passed on, every letter is checked automatically for abuse and personal details. The check uses Google's Gemini API. On Gemini's free plan Google may keep what it checks and have people review it, so don't write anything that identifies you or anyone else.
- A letter is kept for 30 days after it's opened, in case the reader reports it, and then its text is deleted. The link in the chain stays.
- I (the owner) can decrypt a letter **only after its reader reports it**. Every time I do, it's logged, and the page shows how many letters I've read.
- There is no other access to letter text. This repository is the whole system, so you can check.

## License

MIT
