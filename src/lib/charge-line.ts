/**
 * A charge printed in the item table (packing, forwarding, freight, courier), not an item.
 * Such a row has no quantity and no item code. It still counts in the invoice totals, but it is
 * not checked for an item code and is not sent as an item line in the draft GRPO.
 */
const CHARGE_WORDS = /\b(packing|packaging|forwarding|freight|courier)\b/i;

export function isChargeLine(li: { description?: string | null; qty?: string | number | null }): boolean {
  const desc = (li.description || '').trim();
  if (!CHARGE_WORDS.test(desc)) return false;
  const qty = li.qty == null || li.qty === '' ? 0 : Number(li.qty);
  return !Number.isFinite(qty) || qty === 0;
}
