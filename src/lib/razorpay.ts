import Razorpay from 'razorpay';
import crypto from 'crypto';

// Plan prices, in rupees. Change here (and tell SUPER_ADMIN overrides are per-client, not
// per-plan, so this is the default sticker price for new signups/renewals).
export const PLAN_PRICES: Record<'STANDARD' | 'PREMIUM', number> = {
  STANDARD: 1999,
  PREMIUM: 4999,
};

// GST on SaaS subscriptions in India — added on top of the sticker price above, and
// charged as one GST-inclusive total (no separate breakup shown at checkout). Change
// the rate here if it ever moves; every amount actually charged via Razorpay (signup,
// create-order) and every price shown on /billing and /signup derives from this.
export const GST_RATE = 0.18;

export const PLAN_PRICES_WITH_GST: Record<'STANDARD' | 'PREMIUM', number> = {
  STANDARD: Math.round(PLAN_PRICES.STANDARD * (1 + GST_RATE)),
  PREMIUM: Math.round(PLAN_PRICES.PREMIUM * (1 + GST_RATE)),
};

export const PLAN_INVOICE_LIMIT: Record<'STANDARD' | 'PREMIUM', number | null> = {
  STANDARD: 200,
  PREMIUM: null, // unlimited
};

let client: Razorpay | null = null;

export function getRazorpay(): Razorpay {
  if (!client) {
    const key_id = process.env.RAZORPAY_KEY_ID;
    const key_secret = process.env.RAZORPAY_KEY_SECRET;
    if (!key_id || !key_secret) {
      throw new Error('RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not set');
    }
    client = new Razorpay({ key_id, key_secret });
  }
  return client;
}

/** Verifies the signature Razorpay's Checkout returns after a successful payment. */
export function verifyRazorpaySignature(orderId: string, paymentId: string, signature: string): boolean {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret) throw new Error('RAZORPAY_KEY_SECRET is not set');
  const expected = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
  return expected === signature;
}
