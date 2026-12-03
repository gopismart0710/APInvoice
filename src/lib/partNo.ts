// Vendor rule: the part number is printed at the start of the item description, e.g.
// "12631M86J20-SPROCKET,CRANKSHAFT" or "11193M74L00 HOSE, PCV". Pure string logic, no database.

export const PART_RULE_DESCRIPTION_PREFIX = 'DESCRIPTION_PREFIX';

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
