/**
 * Cross-checks an extracted invoice's totals and corrects 6/8/9 misreads when a correction
 * makes the totals tie exactly.
 *
 * Checks (all must pass):
 *  A. sum of line totals == printed invoice total
 *  B. printed taxable + CGST + SGST + IGST == printed invoice total (only when a taxable figure is printed)
 *
 * If a check fails, we try replacing 6, 8 or 9 with one of the other two in the numeric figures
 * that feed these totals. A correction is accepted only when exactly ONE combination of up to
 * MAX_FLIPS replacements makes every check pass. Two or more passing combinations means the
 * invoice is ambiguous and it is flagged instead. Every accepted correction is returned so it
 * can be shown on the invoice.
 */

export const MAX_FLIPS = 3;
export const TIE_TOLERANCE = 0.01; // rupees; per-line rounding can leave a few paise
export const CONFUSABLE_DIGITS = ['6', '8', '9'];

export interface ReconLine {
  total: string;
  discount?: string;
  [k: string]: unknown;
}

export interface ReconInvoice {
  taxableAmount: string;
  cgst: string;
  sgst: string;
  igst: string;
  totalAmount: string;
  lineItems: ReconLine[];
  [k: string]: unknown;
}

export interface Correction {
  field: string;        // e.g. "totalAmount", "lineItems[3].total", "cgst"
  from: string;
  to: string;
  reason: string;
}

export interface ReconResult {
  status: 'ok' | 'corrected' | 'ambiguous' | 'unresolved';
  invoice: ReconInvoice;
  corrections: Correction[];
  candidates: number;  // number of passing replacement combinations found
  notes: string[];
}

const num = (v: unknown): number => {
  const x = parseFloat(String(v ?? '').replace(/,/g, '').replace(/[₹\s]/g, ''));
  return Number.isFinite(x) ? x : 0;
};
const r2 = (x: number) => Math.round(x * 100) / 100;
const hasConfusable = (s: string) => /[689]/.test(s);

/** Returns the checks that fail for this invoice (empty array = all pass). */
export function failingChecks(inv: ReconInvoice): string[] {
  const failures: string[] = [];
  const total = num(inv.totalAmount);
  const lineSum = r2(inv.lineItems.reduce((s, li) => s + num(li.total), 0));
  if (Math.abs(lineSum - total) > TIE_TOLERANCE) failures.push('lines');

  const taxable = num(inv.taxableAmount);
  if (taxable > 0) {
    const tax = num(inv.cgst) + num(inv.sgst) + num(inv.igst);
    if (Math.abs(r2(taxable + tax) - total) > TIE_TOLERANCE) failures.push('summary');
  }
  return failures;
}

/** A position holding a 6, 8 or 9 in a figure that feeds the totals. */
type Slot = { field: string; charIndex: number; from: string };
type Flip = { field: string; charIndex: number; to: string };

function collectSlots(inv: ReconInvoice): Slot[] {
  const slots: Slot[] = [];
  const addField = (field: string, value: string) => {
    for (let i = 0; i < value.length; i++) {
      if (CONFUSABLE_DIGITS.includes(value[i])) slots.push({ field, charIndex: i, from: value[i] });
    }
  };
  for (const f of ['totalAmount', 'taxableAmount', 'cgst', 'sgst', 'igst'] as const) {
    addField(f, String(inv[f] ?? ''));
  }
  inv.lineItems.forEach((li, idx) => {
    addField(`lineItems[${idx}].total`, String(li.total ?? ''));
    if (li.discount) addField(`lineItems[${idx}].discount`, String(li.discount ?? ''));
  });
  return slots;
}

function applyFlips(base: ReconInvoice, flips: Flip[]): ReconInvoice {
  const inv: ReconInvoice = JSON.parse(JSON.stringify(base));
  for (const flip of flips) {
    const m = flip.field.match(/^lineItems\[(\d+)\]\.(\w+)$/);
    const holder: Record<string, unknown> = m ? (inv.lineItems[Number(m[1])] as Record<string, unknown>) : (inv as unknown as Record<string, unknown>);
    const key = m ? m[2] : flip.field;
    const s = String(holder[key] ?? '');
    holder[key] = s.slice(0, flip.charIndex) + flip.to + s.slice(flip.charIndex + 1);
  }
  return inv;
}

/**
 * Searches combinations of 1..MAX_FLIPS replacements (each on a different position).
 * Returns every combination that makes all checks pass. Stops early once two are found.
 */
function searchFlips(base: ReconInvoice, slots: Slot[]): { flips: Flip[]; inv: ReconInvoice }[] {
  const found: { flips: Flip[]; inv: ReconInvoice }[] = [];
  const walk = (start: number, chosen: Flip[]) => {
    if (found.length > 1) return;
    if (chosen.length > 0) {
      const inv = applyFlips(base, chosen);
      if (failingChecks(inv).length === 0) found.push({ flips: chosen, inv });
    }
    if (chosen.length === MAX_FLIPS) return;
    for (let i = start; i < slots.length; i++) {
      const slot = slots[i];
      for (const to of CONFUSABLE_DIGITS) {
        if (to === slot.from) continue;
        walk(i + 1, [...chosen, { field: slot.field, charIndex: slot.charIndex, to }]);
        if (found.length > 1) return;
      }
    }
  };
  walk(0, []);
  return found;
}

export function reconcileInvoice(input: ReconInvoice): ReconResult {
  const notes: string[] = [];
  const failures = failingChecks(input);
  if (failures.length === 0) {
    return { status: 'ok', invoice: input, corrections: [], candidates: 1, notes };
  }

  const slots = collectSlots(input);
  if (slots.length === 0 || slots.length > 60) {
    notes.push(`No 6/8/9 digits to test (or too many: ${slots.length}).`);
    return { status: 'unresolved', invoice: input, corrections: [], candidates: 0, notes };
  }

  const found = searchFlips(input, slots);
  if (found.length === 0) {
    notes.push(`Totals do not tie (${failures.join(', ')}) and no 6/8/9 correction fixes them.`);
    return { status: 'unresolved', invoice: input, corrections: [], candidates: 0, notes };
  }
  if (found.length > 1) {
    notes.push('More than one 6/8/9 correction makes the totals tie. Needs a person to check.');
    return { status: 'ambiguous', invoice: input, corrections: [], candidates: found.length, notes };
  }

  const solution = found[0];
  const corrections: Correction[] = solution.flips.map((flip) => {
    const m = flip.field.match(/^lineItems\[(\d+)\]\.(\w+)$/);
    const from = m ? String((input.lineItems[Number(m[1])] as Record<string, unknown>)[m[2]]) : String((input as unknown as Record<string, unknown>)[flip.field]);
    const to = m ? String((solution.inv.lineItems[Number(m[1])] as Record<string, unknown>)[m[2]]) : String((solution.inv as unknown as Record<string, unknown>)[flip.field]);
    return { field: flip.field, from, to, reason: 'digit 6/8/9 misread; corrected so the invoice totals tie' };
  });
  return { status: 'corrected', invoice: solution.inv, corrections, candidates: 1, notes };
}

export { hasConfusable };
