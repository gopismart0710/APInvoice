/**
 * Suggests the client's internal item code for an invoice line, using the vendor's printed
 * code AND the description together. Nothing is approved automatically: every result is
 * either an exact match, or a suggestion/alert for a reviewer to confirm.
 */

export type MasterItem = { matchAttribute: string; internalCode: string; internalDesc: string };

export type Suggestion =
  | { status: 'EXACT'; internalCode: string; internalDesc: string }
  | { status: 'SUGGESTED'; confidence: 'HIGH' | 'LOW'; internalCode: string; internalDesc: string; reason: string }
  | { status: 'ALERT_DESCRIPTION_MISMATCH'; internalCode: string; internalDesc: string; reason: string }
  | { status: 'CHOOSE'; options: { internalCode: string; internalDesc: string; matchAttribute: string }[]; reason: string }
  | { status: 'UNMATCHED'; reason: string };

const STOP = new Set(['ASSY', 'ASSEMBLY', 'OF', 'THE', 'WITH', 'FOR', 'AND', 'NEW', 'SET']);

/** Upper-case, A/C -> AC, punctuation removed, stop words dropped, short tokens dropped. */
export function tokens(desc: string): Set<string> {
  const cleaned = (desc || '')
    .toUpperCase()
    .replace(/A\/C/g, 'AC')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
  return new Set(cleaned.split(' ').filter((t) => t.length >= 3 && !STOP.has(t)));
}

/** Number of meaningful words the two descriptions share. */
export function sharedWords(a: string, b: string): number {
  const ta = tokens(a);
  let n = 0;
  for (const t of tokens(b)) if (ta.has(t)) n++;
  return n;
}

export function suggestItem(
  vendorCode: string,
  invoiceDesc: string,
  master: MasterItem[],
): Suggestion {
  const code = (vendorCode || '').trim().toUpperCase();
  if (!code) return { status: 'UNMATCHED', reason: 'No item code printed on this line.' };

  const exact = master.find((m) => m.matchAttribute.toUpperCase() === code);
  if (exact) return { status: 'EXACT', internalCode: exact.internalCode, internalDesc: exact.internalDesc };

  // Partial code: ERP code starts with the printed code (needs at least 6 characters).
  const prefixHits = code.length >= 6 ? master.filter((m) => m.matchAttribute.toUpperCase().startsWith(code)) : [];

  if (prefixHits.length === 1) {
    const hit = prefixHits[0];
    const shared = sharedWords(invoiceDesc, hit.internalDesc);
    if (shared > 0) {
      return {
        status: 'SUGGESTED',
        confidence: 'HIGH',
        internalCode: hit.internalCode,
        internalDesc: hit.internalDesc,
        reason: `Code ${code} matches the start of ${hit.matchAttribute}, and the description agrees.`,
      };
    }
    return {
      status: 'ALERT_DESCRIPTION_MISMATCH',
      internalCode: hit.internalCode,
      internalDesc: hit.internalDesc,
      reason: `Code ${code} matches the start of ${hit.matchAttribute}, but the description does not agree ("${invoiceDesc}" vs "${hit.internalDesc}"). Please check before confirming.`,
    };
  }

  if (prefixHits.length > 1) {
    const ranked = prefixHits
      .map((m) => ({ m, s: sharedWords(invoiceDesc, m.internalDesc) }))
      .sort((x, y) => y.s - x.s)
      .map((x) => ({ internalCode: x.m.internalCode, internalDesc: x.m.internalDesc, matchAttribute: x.m.matchAttribute }));
    return {
      status: 'CHOOSE',
      options: ranked,
      reason: `Code ${code} matches ${prefixHits.length} items in the item master. Please choose the right one.`,
    };
  }

  // No code match at all: look for strong description matches (LOW confidence).
  const scored = master
    .map((m) => ({ m, s: sharedWords(invoiceDesc, m.internalDesc) }))
    .filter((x) => x.s >= 2)
    .sort((x, y) => y.s - x.s)
    .slice(0, 3);
  if (scored.length > 0) {
    const best = scored[0].m;
    return {
      status: 'SUGGESTED',
      confidence: 'LOW',
      internalCode: best.internalCode,
      internalDesc: best.internalDesc,
      reason: `No item code match for ${code}. The description is similar to ${best.internalDesc}. Please confirm.`,
    };
  }

  return { status: 'UNMATCHED', reason: `No item matches code ${code} or its description.` };
}
