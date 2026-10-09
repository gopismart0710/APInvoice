// Plan definitions that are safe to import from both server and browser code
// (no Node-only dependencies). Prices live in razorpay.ts, which is server-only.

export type PackTier = 'PACK_200' | 'PACK_500' | 'PACK_1000';
export const PACK_TIERS: PackTier[] = ['PACK_200', 'PACK_500', 'PACK_1000'];

export const PACK_INVOICES: Record<PackTier, number> = { PACK_200: 200, PACK_500: 500, PACK_1000: 1000 };

/** Older databases still hold STANDARD / PREMIUM — map them onto the new packs. */
export function normalizeTier(tier: string | null | undefined): PackTier {
  if (tier === 'PACK_500' || tier === 'PACK_1000' || tier === 'PACK_200') return tier;
  if (tier === 'PREMIUM') return 'PACK_1000';
  return 'PACK_200'; // STANDARD, null, anything unknown
}

export function planLabel(tier: string | null | undefined): string {
  return `${PACK_INVOICES[normalizeTier(tier)]} invoices / month`;
}
