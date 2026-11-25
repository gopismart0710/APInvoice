/**
 * Data-fidelity checkpoint for the invoice-level discount.
 *
 * Source of truth = what is printed on the invoice. A whole-invoice discount is kept only when
 * the printed figures prove it:
 *  - the printed Sub Total (before discount) minus the printed taxable amount equals the discount.
 * If the printed Sub Total equals the taxable amount, there is no discount on the invoice, so the
 * extracted figure is cleared (it is usually GST read by mistake). If there is no printed Sub Total,
 * the discount is kept but flagged for review.
 */
const num = (v: string | null | undefined) => {
  const x = parseFloat(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(x) ? x : 0;
};
const near = (a: number, b: number, tol = 1) => Math.abs(a - b) <= tol;

export function checkInvoiceDiscount(input: {
  discount: string;
  printedSubTotal: string;
  taxable: string;
}): { discount: string; warnings: string[] } {
  const d = num(input.discount);
  if (d <= 0) return { discount: input.discount, warnings: [] };

  const sub = num(input.printedSubTotal);
  const taxable = num(input.taxable);

  if (sub > 0 && taxable > 0) {
    if (near(sub, taxable)) {
      return {
        discount: '',
        warnings: [
          `Extracted discount ₹${d.toFixed(2)} was removed: the printed Sub Total (₹${sub.toFixed(2)}) equals the taxable amount, so the invoice shows no discount. Check the scan if this is wrong.`,
        ],
      };
    }
    if (near(sub - taxable, d)) {
      return { discount: input.discount, warnings: [] }; // proven by the printed figures
    }
    return {
      discount: input.discount,
      warnings: [
        `Discount ₹${d.toFixed(2)} does not match the printed Sub Total (₹${sub.toFixed(2)}) minus taxable (₹${taxable.toFixed(2)}). Please check against the scan.`,
      ],
    };
  }

  return {
    discount: input.discount,
    warnings: [`Discount ₹${d.toFixed(2)} could not be checked: the invoice does not show a Sub Total. Please check against the scan.`],
  };
}
