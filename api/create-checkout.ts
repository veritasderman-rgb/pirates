/**
 * Vytvoří Stripe Checkout Session pro jednorázové odemčení celé hry a vrátí
 * URL, kam klient přesměruje. Secret key jen ze serverového env — nikdy do
 * klienta. Env: STRIPE_SECRET_KEY, STRIPE_PRICE_ID.
 */
import type { VercelRequest, VercelResponse } from './_lib/http.js'
import Stripe from 'stripe'

/** Návrat z platby jen na adresu, ze které požadavek přišel. */
export function safeOrigin(origin: unknown, host: string | undefined): string {
  if (typeof origin === 'string') {
    try {
      const u = new URL(origin)
      if (u.host === host && (u.protocol === 'https:' || u.protocol === 'http:')) return u.origin
    } catch { /* neplatná adresa */ }
  }
  return `https://${host}`
}

/** Jen cesta v rámci webu, bez dotazu a kotvy. */
export function safePath(path: unknown): string {
  return typeof path === 'string' && /^\/(?!\/)[^?#\\\s]*$/.test(path) ? path : '/'
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== 'POST') { res.status(405).json({ error: 'method not allowed' }); return }
  const key = process.env.STRIPE_SECRET_KEY
  const price = process.env.STRIPE_PRICE_ID
  if (!key || !price) { res.status(500).json({ error: 'payments not configured' }); return }

  const body = (req.body ?? {}) as { origin?: string; path?: string }
  const host = req.headers.host
  const origin = safeOrigin(body.origin, host)
  const path = safePath(body.path)

  try {
    const stripe = new Stripe(key)
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ price, quantity: 1 }],
      customer_creation: 'always', // ať jde purchase dohledat e-mailem (restore)
      allow_promotion_codes: true,
      success_url: `${origin}${path}?purchase=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}${path}?purchase=cancel`,
    })
    res.status(200).json({ url: session.url })
  } catch {
    res.status(500).json({ error: 'could not create checkout session' })
  }
}
