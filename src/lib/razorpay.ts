import Razorpay from 'razorpay';
import crypto from 'crypto';

import { PackTier, PACK_TIERS, PACK_INVOICES, normalizeTier } from '@/lib/plan-labels';
export { PACK_TIERS, normalizeTier };
export type { PackTier };

// Pack prices, in rupees, BEFORE GST. 30-day validity, no rollover. Change here — every
// amount charged via Razorpay and every price shown on /billing derives from these.
export const PLAN_PRICES: Record<PackTier, number> = {
  PACK_200: 799,
  PACK_500: 1299,
  PACK_1000: 1499,
  PACK_2000: 9990,
};

// GST on SaaS subscriptions in India — added on top of the price above, and charged as
// one GST-inclusive total (no separate breakup shown at checkout).
export const GST_RATE = 0.18;

export const PLAN_PRICES_WITH_GST: Record<PackTier, number> = {
  PACK_200: Math.round(PLAN_PRICES.PACK_200 * (1 + GST_RATE)),
  PACK_500: Math.round(PLAN_PRICES.PACK_500 * (1 + GST_RATE)),
  PACK_1000: Math.round(PLAN_PRICES.PACK_1000 * (1 + GST_RATE)),
  PACK_2000: Math.round(PLAN_PRICES.PACK_2000 * (1 + GST_RATE)),
};

// Annual plan: the customer pays for 10 months and gets 12 months (365 days).
export const ANNUAL_PAID_MONTHS = 10;
export const ANNUAL_PERIOD_DAYS = 365;
// Invoice quota for an annual period = the monthly quota x this multiplier.
// Change here if the annual quota should be different.
export const ANNUAL_INVOICE_MULTIPLIER = 12;

export function annualPriceWithGst(tier: PackTier): number {
  return PLAN_PRICES_WITH_GST[tier] * ANNUAL_PAID_MONTHS;
}

export const PLAN_INVOICE_LIMIT: Record<PackTier, number> = PACK_INVOICES;

// Top-up: extra invoices added to the CURRENT period only (they expire with it).
export const TOPUP_SIZE = 100;
export const TOPUP_PRICE = 299; // before GST, per block of TOPUP_SIZE
export const TOPUP_PRICE_WITH_GST = Math.round(TOPUP_PRICE * (1 + GST_RATE));
export const TOPUP_MAX_UNITS = 10;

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
