/**
 * Checks an invoice before it is pushed to a draft GRPO in the ERP.
 * Pure functions, no database or network. The ERP push itself is not built yet
 * (waiting for the draft GRPO API spec); this only says what would be sent is complete.
 */

export type GrpoLine = {
  lineNo: number | null;
  vendorItemCode: string | null;
  matchedInternalCode: string | null;
  matchStatus: string | null;
  qty: string | null;
  rate: string | null;
  discount: string | null;
  gstRate: string | null;
  total: string | null;
};

export type GrpoInvoice = {
  invoiceNumber: string;
  invoiceDate: string | null;
  vendorCode: string | null;
  invoiceLevelDiscount: string | null;
  totalAmount: string | null;
  cgst: string | null;
  sgst: string | null;
  igst: string | null;
};

export type GrpoCheck = {
  ok: boolean;
  headerErrors: string[];
  lines: { lineNo: number | null; vendorItemCode: string | null; errors: string[] }[];
};

// Match states that mean a reviewer has accepted the item code.
const ACCEPTED_MATCH = ['EXACT', 'RULE_MATCH', 'AUTO_ACCEPTED', 'CONFIRMED'];
// Allowed difference between our total and the invoice total (rupees), for rounding.
export const TOTAL_TOLERANCE = 1;

const isBlank = (v: string | null | undefined) => v == null || String(v).trim() === '';
const toNum = (v: string | null | undefined) => {
  if (isBlank(v)) return null;
  const n = Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : null;
};

export function validateForGrpo(inv: GrpoInvoice, lines: GrpoLine[]): GrpoCheck {
  const headerErrors: string[] = [];
  if (isBlank(inv.vendorCode)) headerErrors.push('Vendor has no ERP vendor code');
  if (isBlank(inv.invoiceNumber)) headerErrors.push('Vendor invoice number is missing');
  if (isBlank(inv.invoiceDate)) headerErrors.push('Invoice date is missing');
  const total = toNum(inv.totalAmount);
  if (total == null || total < 0) headerErrors.push('Invoice total is missing or not a number');
  const docDisc = toNum(inv.invoiceLevelDiscount);
  if (!isBlank(inv.invoiceLevelDiscount) && (docDisc == null || docDisc < 0)) {
    headerErrors.push('Invoice-level discount is not a valid amount');
  }

  const lineResults = lines.map((l) => {
    const errors: string[] = [];
    if (isBlank(l.matchedInternalCode) || !ACCEPTED_MATCH.includes(String(l.matchStatus))) {
      errors.push('Item code is not confirmed');
    }
    const qty = toNum(l.qty);
    if (qty == null || qty <= 0) errors.push('Quantity must be more than 0');
    const rate = toNum(l.rate);
    if (rate == null || rate < 0) errors.push('Rate is missing or not a number');
    if (!isBlank(l.discount)) {
      const d = toNum(l.discount);
      if (d == null || d < 0 || d > 100) errors.push('Discount % must be between 0 and 100');
    }
    const gst = toNum(l.gstRate);
    if (gst == null || gst < 0) errors.push('Tax rate is missing');
    return { lineNo: l.lineNo, vendorItemCode: l.vendorItemCode, errors };
  });

  // Header total: sum of line totals, less invoice-level discount, plus invoice GST, should equal the invoice total.
  // Assumes each line total is before tax. Confirm this against real invoices before relying on it.
  if (total != null && lines.length > 0) {
    const lineSum = lines.reduce((s, l) => s + (toNum(l.total) ?? 0), 0);
    const gst = [inv.cgst, inv.sgst, inv.igst].reduce((s, v) => s + (toNum(v) ?? 0), 0);
    const expected = lineSum - (docDisc ?? 0) + gst;
    if (Math.abs(expected - total) > TOTAL_TOLERANCE) {
      headerErrors.push(`Lines add up to ${expected.toFixed(2)} but invoice total is ${total.toFixed(2)}`);
    }
  }

  const ok = headerErrors.length === 0 && lineResults.every((r) => r.errors.length === 0);
  return { ok, headerErrors, lines: lineResults };
}
