// Prepares the local stack for the browser tests: an empty chain plus letter #1.
// Prints the letter so the Playwright run can check what the first visitor receives.
import { letterText, resetChain, seedGenesis, sql } from '../integration/helpers.ts'

await resetChain()
const first = letterText('browser test\'s first')
await seedGenesis(first)
await sql.end({ timeout: 5 })
console.log(first)
