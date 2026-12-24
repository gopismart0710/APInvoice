/**
 * A charge printed in the item table or the totals area (packing, forwarding, freight, courier,
 * platform charges), not an item. It still counts in the invoice totals, but it is not checked for
 * an item code and is not sent as an item line in the draft GRPO.
 *
 * A line is a charge when the reader marked it as one (LineType "CHARGE", stored as isCharge), when its
 * description names a platform charge, or, for older lines, when its description names another charge
 * word and it has no quantity.
 */
const CHARGE_WORDS = /\b(packing|packaging|forwarding|freight|courier)\b/i;
const PLATFORM_CHARGE = /\bplatform\s+charges?\b/i;

export function isChargeLine(li: {
  isCharge?: boolean | null;
  description?: string | null;
  qty?: string | number | null;
}): boolean {
  if (li.isCharge === true) return true;
  const desc = (li.description || '').trim();
  if (PLATFORM_CHARGE.test(desc)) return true;
  if (!CHARGE_WORDS.test(desc)) return false;
  const qty = li.qty == null || li.qty === '' ? 0 : Number(li.qty);
  return !Number.isFinite(qty) || qty === 0;
}
