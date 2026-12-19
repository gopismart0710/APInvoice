// Vendor rule: the part number is printed at the start of the item description, e.g.
// "12631M86J20-SPROCKET,CRANKSHAFT" or "11193M74L00 HOSE, PCV". Pure string logic, no database.

export const PART_RULE_DESCRIPTION_PREFIX = 'DESCRIPTION_PREFIX';
// The printed item code wraps onto two lines, so it arrives with a space inside (e.g. "2871886001 05").
// Removing all spaces gives the code the item master stores.
export const PART_RULE_NO_SPACE = 'NO_SPACE';
// The first 3 characters of the printed code are the vendor's warehouse prefix (e.g. "006"), not part
// of the part number. Matching also tries the code without them. Exact match is always tried first.
export const PART_RULE_DROP_WAREHOUSE = 'DROP_WAREHOUSE_3';

// Vendors (by GSTIN) whose invoices print the part number at the start of the description.
// Automatic: no staff action. Only invoices from these exact GSTINs are affected.
export const KNOWN_VENDOR_PART_RULES: Record<string, string> = {
  '33AAEFJ6182A1ZR': PART_RULE_DESCRIPTION_PREFIX, // Jailaxmi Motor, Salem
  '33AAGCJ6429F2ZM': PART_RULE_NO_SPACE,           // Jagadamba Auto Private Limited
  '33AAACT8593J1ZX': PART_RULE_DROP_WAREHOUSE,     // TVS Smart Mobility Private Limited, Coimbatore
  '33AAEFC3377J1ZG': PART_RULE_NO_SPACE,           // GRG Global Ventures, Coimbatore (Mobis parts)
};

/**
 * The rule that applies to this vendor's invoices. An explicit per-vendor setting wins
 * ('OFF' turns the known rule off); otherwise the built-in list by GSTIN decides. Any other
 * vendor gets null, which leaves matching exactly as it was.
 */
export function effectivePartNoRule(vendor: { gstin: string; partNoRule?: string | null } | null | undefined): string | null {
  if (!vendor) return null;
  if (vendor.partNoRule === 'OFF') return null;
  if (vendor.partNoRule) return vendor.partNoRule;
  return KNOWN_VENDOR_PART_RULES[(vendor.gstin || '').trim().toUpperCase()] ?? null;
}

/** Looks like a part number: at least 6 characters, letters/digits only, and at least one digit. */
export function isPartLike(token: string): boolean {
  return token.length >= 6 && /^[A-Za-z0-9]+$/.test(token) && /\d/.test(token);
}

/**
 * Candidate part numbers from a description, in the order to try:
 * 1) the text before the first space or hyphen,
 * 2) the text after it (the next word), only if that is also part-like.
 * Plain words such as "WEATHERSTRIP" or "DR" are never candidates, because they fail isPartLike.
 */
export function descriptionPartCandidates(description: string): string[] {
  const d = (description || '').trim();
  if (!d) return [];
  const clean = (t: string) => t.replace(/[,.;:]+$/, '');
  const m = d.match(/^([^\s-]+)[\s-]+(.*)$/);
  if (!m) return isPartLike(clean(d)) ? [clean(d)] : [];
  const first = clean(m[1]);
  const second = clean((m[2].match(/^([^\s-]+)/)?.[1]) ?? '');
  const out: string[] = [];
  if (isPartLike(first)) out.push(first);
  if (isPartLike(second) && second !== first) out.push(second);
  return out;
}
