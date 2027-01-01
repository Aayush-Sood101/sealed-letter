// Public configuration. These values are safe in a browser: the key is Supabase's publishable
// key (row level security and the functions decide what it can do), and the site key is public.
// If one is missing (for example while the site is being set up), the page still loads and says
// so, instead of showing a blank screen.
const url = import.meta.env.VITE_SUPABASE_URL ?? ''
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? ''
const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? ''

export const BACKEND_READY = Boolean(url && key)
export const CAPTCHA_READY = Boolean(siteKey)
export const SUPABASE_URL: string = url || 'https://backend.invalid'
export const SUPABASE_KEY: string = key || 'missing'
export const TURNSTILE_SITE_KEY: string = siteKey
