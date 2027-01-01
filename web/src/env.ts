// Public configuration. These values are safe in a browser: the key is Supabase's publishable
// key (row level security and the functions decide what it can do), and the site key is public.
export const SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL
export const SUPABASE_KEY: string = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const TURNSTILE_SITE_KEY: string = import.meta.env.VITE_TURNSTILE_SITE_KEY

if (!SUPABASE_URL || !SUPABASE_KEY || !TURNSTILE_SITE_KEY) {
  throw new Error('VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY and VITE_TURNSTILE_SITE_KEY must be set')
}
