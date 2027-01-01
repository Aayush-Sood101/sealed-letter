// The service-role client and caller identification.
import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2.121.0'
import { HttpError } from './http.ts'

let admin: SupabaseClient | null = null

function secretKey(): string {
  const keys = Deno.env.get('SUPABASE_SECRET_KEYS')
  if (keys) {
    try {
      const parsed = JSON.parse(keys) as Record<string, string>
      if (parsed.default) return parsed.default
    } catch {
      // fall back to the legacy key
    }
  }
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (legacy) return legacy
  throw new Error('no Supabase secret key in the environment')
}

export function db(): SupabaseClient {
  admin ??= createClient(Deno.env.get('SUPABASE_URL')!, secretKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  return admin
}

function bearer(req: Request): string | null {
  const header = req.headers.get('authorization') ?? ''
  const match = header.match(/^Bearer\s+(\S+)$/i)
  return match ? match[1]! : null
}

// The signed-in caller, or null. A key (not a user token) on the header counts as no caller.
export async function optionalUser(req: Request): Promise<User | null> {
  const token = bearer(req)
  if (!token || token.startsWith('sb_')) return null
  const { data, error } = await db().auth.getUser(token)
  if (error || !data.user) return null
  return data.user
}

export async function requireUser(req: Request): Promise<User> {
  const user = await optionalUser(req)
  if (!user) {
    throw new HttpError(
      401,
      'sign_in_required',
      'Your session has expired. Please reload the page.',
    )
  }
  return user
}

// Calls a SECURITY DEFINER function. Postgres `raise exception 'code'` arrives as the message.
export async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db().rpc(name, args)
  if (error) throw new RpcError(error.message, error.code ?? '')
  return data as T
}

export class RpcError extends Error {
  constructor(readonly codeText: string, readonly sqlState: string) {
    super(codeText)
    this.name = 'RpcError'
  }
}
