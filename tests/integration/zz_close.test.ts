// Test modules share one isolate, so the shared database pool is closed once, after the rest.
import { itest, sql } from './helpers.ts'

itest('close database connections', async () => {
  await sql.end({ timeout: 5 })
})
