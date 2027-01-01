// Responses, CORS and errors shared by every function. Errors carry a short code for the page and
// a plain sentence for the visitor; stack traces and letter text never leave the function.

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

export function allowedOrigins(env: { get(key: string): string | undefined }): string[] {
  return (env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean)
}

export function corsHeaders(req: Request, origins: string[]): Record<string, string> {
  const origin = req.headers.get('origin')
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
  if (origin && origins.includes(origin)) headers['Access-Control-Allow-Origin'] = origin
  return headers
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  })
}

export async function readJson(req: Request, maxBytes = 16_384): Promise<Record<string, unknown>> {
  const text = await req.text()
  if (text.length > maxBytes) throw new HttpError(413, 'too_large', 'That request is too large.')
  try {
    const value = JSON.parse(text)
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {
    // fall through
  }
  throw new HttpError(400, 'bad_request', 'That request could not be read.')
}

type Handler = (req: Request) => Promise<Response>

// Wraps a handler with CORS, OPTIONS handling and safe error responses.
export function serve(name: string, handler: Handler): (req: Request) => Promise<Response> {
  const origins = allowedOrigins(Deno.env)
  return async (req: Request) => {
    const cors = corsHeaders(req, origins)
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    try {
      const res = await handler(req)
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v)
      return res
    } catch (err) {
      if (err instanceof HttpError) {
        return json({ error: err.code, message: err.message, ...err.extra }, err.status, cors)
      }
      // Log the error type only. Messages from libraries could echo request content.
      console.error(`${name}: unexpected ${(err as Error)?.name ?? 'error'}`)
      return json(
        { error: 'internal', message: 'Something went wrong on our side. Please try again.' },
        500,
        cors,
      )
    }
  }
}
