import { validateForGrpo, type GrpoLine } from '@/lib/grpo-validate';
import { isChargeLine } from '@/lib/charge-line';

/**
 * Builds the draft GRPO payload for one invoice, in the shape proposed to the ERP team.
 * Read-only: nothing is sent. Missing values are shown as placeholders, so the ERP team can see gaps.
 */

const VENDOR_PLACEHOLDER = '<SAP vendor code - pending>';
const ITEM_PLACEHOLDER = '<item code not matched>';
const CHARGE_PLACEHOLDER = '<charge - ERP to map to an expense account>';

/** DD-MM-YYYY (as printed) to YYYY-MM-DD. Returns the input unchanged if it is not in that form. */
export function isoDate(d: string | null | undefined): string | null {
  if (!d) return null;
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(d.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : d.trim();
}

const num = (v: string | null | undefined): number | null => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** Discount % derived from the line discount amount, on qty x rate. Shown as derived in the doc. */
function discountPercent(qty: number | null, rate: number | null, discount: number | null): number {
  if (!qty || !rate || !discount) return 0;
  return Math.round((discount / (qty * rate)) * 10000) / 100;
}

type InvoiceForDraft = {
  invoiceNumber: string;
  invoiceDate: string | null;
  vendorGstin: string | null;
  invoiceLevelDiscount: string | null;
  totalAmount: string | null;
  irn?: string | null;
  shipFromZip?: string | null;
  ewayBillNo?: string | null;
  cgst: string | null;
  sgst: string | null;
  igst: string | null;
  vendor: { vendorCode: string | null; name: string } | null;
};

type LineForDraft = GrpoLine & {
  description: string | null;
  discount: string | null;
  taxable?: string | null;
  cgst?: string | null;
  sgst?: string | null;
  igst?: string | null;
};

/**
 * Line total for the draft. When the invoice did not print one, it is the taxable value plus its GST
 * (the GST on the line, or the line's GST rate on the taxable value). Null only if there is no taxable value.
 */
function lineTotal(l: LineForDraft): number | null {
  const printed = num(l.total);
  if (printed !== null) return printed;
  const taxable = num(l.taxable);
  if (taxable === null) return null;
  const lineTax = (num(l.cgst) ?? 0) + (num(l.sgst) ?? 0) + (num(l.igst) ?? 0);
  const gst = lineTax > 0 ? lineTax : taxable * ((num(l.gstRate) ?? 0) / 100);
  return Math.round((taxable + gst) * 100) / 100;
}

export function buildDraft(inv: InvoiceForDraft, allLines: LineForDraft[]) {
  // Packing, forwarding and freight rows are charges, not items: they are sent as charge lines (isCharge),
  // so the draft total still matches the invoice. They are not checked for an item code.
  const charges = allLines.filter((l) => isChargeLine(l));
  const lines = allLines.filter((l) => !isChargeLine(l));
  const check = validateForGrpo(
    {
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: inv.invoiceDate,
      vendorCode: inv.vendor?.vendorCode ?? null,
      vendorGstin: inv.vendorGstin ?? null,
      invoiceLevelDiscount: inv.invoiceLevelDiscount,
      totalAmount: inv.totalAmount,
      cgst: inv.cgst,
      sgst: inv.sgst,
      igst: inv.igst,
    },
    lines.map((l) => ({
      lineNo: l.lineNo,
      vendorItemCode: l.vendorItemCode,
      matchedInternalCode: l.matchedInternalCode,
      matchStatus: l.matchStatus,
      qty: l.qty,
      rate: l.rate,
      discount: l.discount,
      gstRate: l.gstRate,
      total: l.total,
    })),
  );

  const payload = {
    vendorCode: inv.vendor?.vendorCode ?? VENDOR_PLACEHOLDER,
    vendorName: inv.vendor?.name ?? null,
    vendorGstin: inv.vendorGstin ?? null,
    vendorInvoiceNo: inv.invoiceNumber,
    U_IRN: inv.irn?.trim() || '',
    U_EWBNo: inv.ewayBillNo?.trim() || '',
    U_ZipCode: inv.shipFromZip?.trim() || '',
    invoiceDate: isoDate(inv.invoiceDate),
    invoiceLevelDiscount: num(inv.invoiceLevelDiscount) ?? 0,
    invoiceTotal: num(inv.totalAmount),
    lines: [
      ...lines.map((l, idx) => {
        const qty = num(l.qty);
        const rate = num(l.rate);
        return {
          lineNo: l.lineNo ?? idx + 1, // older saves have no number: use the line's position
          itemCode: l.matchedInternalCode ?? ITEM_PLACEHOLDER,
          vendorItemCode: l.vendorItemCode,
          description: l.description,
          qty,
          discountPercent: discountPercent(qty, rate, num(l.discount)),
          rate,
          taxRate: num(l.gstRate),
          total: lineTotal(l),
          isCharge: false,
        };
      }),
      ...charges.map((c) => ({
        lineNo: c.lineNo,
        itemCode: CHARGE_PLACEHOLDER,
        vendorItemCode: null,
        description: c.description,
        qty: 0,
        discountPercent: 0,
        rate: 0,
        taxRate: num(c.gstRate),
        total: lineTotal(c),
        isCharge: true,
      })),
    ],
  };

  const issues = [
    ...check.headerErrors,
    ...check.lines.flatMap((l) => l.errors.map((e: string) => `line ${l.lineNo}: ${e}`)),
    ...lines.filter((l) => lineTotal(l) === null).map((l) => `line ${l.lineNo}: total is missing`),
    ...charges.filter((c) => lineTotal(c) === null).map((c) => `line ${c.lineNo}: total is missing`),
  ];
  // Only these block the JSON: the vendor (code and GSTIN) and an internal part number on every line.
  // Other open points are still listed, but do not stop the JSON.
  const BLOCKING = ['Vendor has no ERP vendor code', 'Vendor GSTIN is missing', 'Item code is not confirmed', 'total is missing'];
  const blocking = issues.filter((i) => BLOCKING.some((b) => i.includes(b)));
  return { payload, issues, ok: blocking.length === 0 };
}
