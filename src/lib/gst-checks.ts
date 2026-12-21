import { isChargeLine } from './charge-line';
// Arithmetic and GST sanity checks on an extracted invoice. Pure functions — safe to run
// in the browser and on the server. Every result is a WARNING for a human reviewer, never
// an automatic rejection: freight, cess, TCS, mixed rates or delivery-state rules can make a
// perfectly valid invoice trip a check.

export const STATE_NAMES: Record<string, string> = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura',
  '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra',
  '28': 'Andhra Pradesh (old)', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala',
  '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar', '36': 'Telangana', '37': 'Andhra Pradesh',
  '38': 'Ladakh', '97': 'Other Territory', '99': 'Centre Jurisdiction',
};

/** GST rates (%) treated as normal. Edit here. 12 and 28 are older slabs that still appear on
 *  older/back-dated invoices and credit notes — remove them if you want them flagged. */
export const ALLOWED_GST_RATES = [0, 0.25, 1.5, 3, 5, 12, 18, 28, 40];
const RATE_TOLERANCE = 0.35; // percentage points, to absorb rounding

const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Format + state code + check character of a 15-character GSTIN. */
export function isValidGstin(raw: string | null | undefined): boolean {
  const g = (raw ?? '').trim().toUpperCase();
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return false;
  if (!STATE_NAMES[g.slice(0, 2)]) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = CHARS.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(v / 36) + (v % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36] === g[14];
}

export const gstinState = (g: string | null | undefined): string | null => {
  const t = (g ?? '').trim();
  return /^\d{2}/.test(t) ? t.slice(0, 2) : null;
};

const n = (v: string | null | undefined): number => {
  const x = parseFloat(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(x) ? x : 0;
};
const inr = (x: number) => `₹${x.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const stateLabel = (code: string) => `${STATE_NAMES[code] ?? 'state'} (${code})`;

export interface CheckableInvoice {
  invoiceNumber: string;
  vendorGstin: string | null;
  buyerGstin?: string | null;
  taxableAmount: string | null;
  invoiceLevelDiscount?: string | null;
  cgst: string | null;
  sgst: string | null;
  igst: string | null;
  totalAmount: string | null;
  lineItems: { taxable: string; total: string; gstRate: string; cgst: string; sgst: string; igst: string; matchedInternalCode?: string | null; matchStatus?: string | null; description?: string | null; qty?: string | number | null }[];
}

/** Returns human-readable warnings; an empty list means every check passed. */
export function invoiceWarnings(inv: CheckableInvoice, clientGstin?: string | null): string[] {
  const out: string[] = [];
  const taxable = n(inv.taxableAmount);
  const cgst = n(inv.cgst), sgst = n(inv.sgst), igst = n(inv.igst);
  const total = n(inv.totalAmount);
  const tax = cgst + sgst + igst;

  if (!inv.invoiceNumber || inv.invoiceNumber.startsWith('UNREAD-')) out.push('Invoice number could not be read — please enter or re-scan.');
  if (!total) out.push('Invoice total could not be read.');

  // 1. GSTIN sanity
  if (inv.vendorGstin && !isValidGstin(inv.vendorGstin)) out.push(`Vendor GSTIN "${inv.vendorGstin}" looks invalid (wrong format or check digit) — possible misread.`);
  if (inv.buyerGstin && !isValidGstin(inv.buyerGstin)) out.push(`Buyer GSTIN "${inv.buyerGstin}" looks invalid (wrong format or check digit) — possible misread.`);
  const own = (clientGstin ?? '').trim().toUpperCase();
  if (own && inv.buyerGstin && inv.buyerGstin.trim().toUpperCase() !== own) {
    out.push(`Invoice is billed to GSTIN ${inv.buyerGstin.trim().toUpperCase()}, not your registered GSTIN ${own}.`);
  }

  // 1b. Every line needs an internal item code (the same rule as the draft JSON gate)
  const ACCEPTED_CODE = ['EXACT', 'RULE_MATCH', 'AUTO_ACCEPTED', 'CONFIRMED'];
  const noCode = inv.lineItems.filter((li) => !isChargeLine(li) && (!li.matchedInternalCode || !ACCEPTED_CODE.includes(String(li.matchStatus)))).length;
  if (noCode > 0) out.push(`${noCode} line(s) have no internal item code. Pick one with Find item before the draft JSON can be made.`);

  // 2. Line items add up to the taxable amount
  // Compare TAXABLE values only. Line totals include GST, so comparing them with the
  // taxable amount gives false alarms. If any line has no taxable value, say so instead.
  const missingTaxable = inv.lineItems.filter((li) => !(n(li.taxable) > 0)).length;
  if (missingTaxable > 0) {
    out.push(`${missingTaxable} line(s) have no taxable value captured, so line-level totals could not be checked. Please compare them with the scan.`);
  }
  const lineSum = inv.lineItems.reduce((s, li) => s + n(li.taxable), 0);
  if (taxable > 0 && lineSum > 0 && missingTaxable === 0) {
    const tol = Math.max(2, taxable * 0.005);
    // The printed lines are before the invoice-level discount, and the taxable amount is after it. A gap
    // equal to that discount is expected, so it is not reported as a misread line.
    const invDiscount = n(inv.invoiceLevelDiscount);
    const gapIsDiscount = invDiscount > 0 && Math.abs(lineSum - (taxable + invDiscount)) <= tol;
    if (Math.abs(lineSum - taxable) > tol && !gapIsDiscount) {
      out.push(`Line items add up to ${inr(lineSum)} but the invoice taxable amount is ${inr(taxable)} (difference ${inr(Math.abs(lineSum - taxable))}) — a line may be missing or misread.`);
    }
  }

  // 3. Taxable + tax = total
  if (taxable > 0 && total > 0) {
    const expected = taxable + tax;
    const diff = total - expected;
    if (Math.abs(diff) > 2) {
      out.push(`Taxable ${inr(taxable)} + tax ${inr(tax)} = ${inr(expected)}, but the invoice total is ${inr(total)} (difference ${inr(Math.abs(diff))}). Check for freight, cess, TCS or a misread figure.`);
    }
  }

  // 4. CGST/SGST vs IGST against the two states
  const vState = gstinState(inv.vendorGstin);
  const bState = gstinState(inv.buyerGstin) ?? gstinState(clientGstin);
  if (igst > 0 && (cgst > 0 || sgst > 0)) {
    out.push('Both IGST and CGST/SGST are charged on the same invoice — normally only one applies.');
  }
  if (Math.abs(cgst - sgst) > 1) out.push(`CGST (${inr(cgst)}) and SGST (${inr(sgst)}) differ — they are normally equal.`);
  if (vState && bState && tax > 0) {
    if (vState === bState && igst > 0 && cgst === 0 && sgst === 0) {
      out.push(`Vendor and buyer are both in ${stateLabel(vState)}, but IGST was charged — CGST + SGST is normally expected for same-state supply.`);
    }
    if (vState !== bState && igst === 0 && (cgst > 0 || sgst > 0)) {
      out.push(`Vendor is in ${stateLabel(vState)} and buyer in ${stateLabel(bState)}, but CGST + SGST was charged — IGST is normally expected for a supply between states (unless goods are delivered inside the vendor's state). Please verify.`);
    }
  }

  // 5. GST rate is a normal slab
  // A line shown as its CGST or SGST half (e.g. 9%) is fine when the full rate (18%) is a standard slab.
  const rateOk = (r: number) => ALLOWED_GST_RATES.some((a) => Math.abs(a - r) <= RATE_TOLERANCE || Math.abs(a - 2 * r) <= RATE_TOLERANCE);
  const lineRates = Array.from(new Set(inv.lineItems.map((li) => n(li.gstRate)).filter((r) => r > 0)));
  const badLine = lineRates.filter((r) => !rateOk(r));
  if (badLine.length) {
    out.push(`GST rate ${badLine.map((r) => `${r}%`).join(', ')} on a line is not a standard rate (${ALLOWED_GST_RATES.filter((r) => r > 0).join(', ')}%) — check the invoice.`);
  } else if (lineRates.length === 0 && taxable > 0 && tax > 0) {
    const eff = (tax / taxable) * 100;
    if (!rateOk(eff)) {
      out.push(`Overall GST works out to ${eff.toFixed(2)}% of the taxable amount, which is not a standard rate — it could be mixed-rate items, or a rate/amount misread.`);
    }
  }

  return out;
}
