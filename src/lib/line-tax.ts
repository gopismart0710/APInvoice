/**
 * Works out each line's taxable value and discount from the invoice's own printed figures.
 *
 * Indian invoices come in three layouts for their line totals:
 *  1. GST_INCLUSIVE: line totals include GST (e.g. Ganesh Auto). taxable = total / (1 + GST rate).
 *  2. PRE_GST_AFTER_DISCOUNT: line totals are the taxable value already (after discount).
 *  3. PRE_GST_BEFORE_DISCOUNT: line totals are qty x rate before discount (e.g. MCOI).
 *     taxable = total - discount.
 *
 * The layout is chosen by checking which one makes the line figures add up to the invoice's
 * own printed totals. If none fits, the model's figures are kept and the invoice is flagged
 * for review, rather than guessing.
 */

export type HeaderFigures = {
  taxableAmount: string;
  cgst: string;
  sgst: string;
  igst: string;
  totalAmount: string;
};

export type LineFigures = {
  qty: string;
  rate: string;
  taxable: string;        // model's reading (used only when the layout cannot be confirmed)
  discount: string;       // discount AMOUNT as printed, if any
  discountPercent: string;
  cdPercent: string;
  total: string;
  gstRate: string;        // per-line GST% only if the invoice prints it per line
};

export type ResolvedLine = {
  taxable: number;
  discount: number | null;   // null when it cannot be determined
  method: string;
};

export type ResolvedInvoice = {
  layout: 'GST_INCLUSIVE' | 'PRE_GST_AFTER_DISCOUNT' | 'PRE_GST_BEFORE_DISCOUNT' | 'UNCONFIRMED';
  lines: ResolvedLine[];
  warnings: string[];
};

const num = (v: unknown): number => {
  const x = parseFloat(String(v ?? '').replace(/,/g, '').replace(/[₹\s]/g, ''));
  return Number.isFinite(x) ? x : 0;
};
const r2 = (x: number) => Math.round(x * 100) / 100;
const tolerance = (ref: number) => Math.max(2, Math.abs(ref) * 0.001);
const near = (a: number, b: number, ref: number) => Math.abs(a - b) <= tolerance(ref);

export function resolveLineTaxes(header: HeaderFigures, lines: LineFigures[]): ResolvedInvoice {
  const warnings: string[] = [];
  const headerTaxable = num(header.taxableAmount);
  const headerTotal = num(header.totalAmount);
  const headerTax = num(header.cgst) + num(header.sgst) + num(header.igst);
  const headerRate = headerTaxable > 0 && headerTax > 0 ? headerTax / headerTaxable : null;

  if (lines.length === 0) return { layout: 'UNCONFIRMED', lines: [], warnings };

  const rows = lines.map((li) => {
    const qty = num(li.qty);
    const rate = num(li.rate);
    const gross = qty * rate;
    const dis = num(li.discountPercent);
    const cd = num(li.cdPercent);
    const amountDiscount = num(li.discount);
    const total = num(li.total);
    const lineGst = num(li.gstRate);
    const gstRate = lineGst > 0 ? lineGst / 100 : headerRate;

    // Discount from percentages: Dis% first, then CD% on the remainder.
    let discount: number | null = null;
    if (gross > 0 && (dis > 0 || cd > 0)) discount = gross - gross * (1 - dis / 100) * (1 - cd / 100);
    else if (amountDiscount > 0) discount = amountDiscount;

    return { gross, total, modelTaxable: num(li.taxable), gstRate, discount };
  });

  const sumTotal = rows.reduce((s, r) => s + r.total, 0);
  const sumDiscount = rows.reduce((s, r) => s + (r.discount ?? 0), 0);
  const anyDiscount = rows.some((r) => (r.discount ?? 0) > 0);

  // --- Pick the layout ---
  let layout: ResolvedInvoice['layout'] = 'UNCONFIRMED';
  const canInclusive = headerRate !== null && headerTotal > 0 && rows.every((r) => r.total > 0 && r.gstRate !== null);
  if (canInclusive && near(sumTotal, headerTotal, headerTotal)) {
    layout = 'GST_INCLUSIVE';
  } else if (headerTaxable > 0 && anyDiscount && near(sumTotal - sumDiscount, headerTaxable, headerTaxable)) {
    layout = 'PRE_GST_BEFORE_DISCOUNT';
  } else if (headerTaxable > 0 && near(sumTotal, headerTaxable, headerTaxable)) {
    layout = 'PRE_GST_AFTER_DISCOUNT';
  } else if (headerTaxable > 0 && near(sumTotal - sumDiscount, headerTaxable, headerTaxable)) {
    layout = 'PRE_GST_BEFORE_DISCOUNT';
  }

  // --- Work out each line under the chosen layout ---
  const out: ResolvedLine[] = rows.map((r) => {
    if (layout === 'GST_INCLUSIVE' && r.gstRate !== null) {
      const taxable = r.total / (1 + r.gstRate);
      const discount = r.gross > 0 ? Math.max(0, r.gross - taxable) : null;
      return { taxable, discount, method: 'total / (1 + GST rate)' };
    }
    if (layout === 'PRE_GST_BEFORE_DISCOUNT') {
      const discount = r.discount ?? (r.gross > 0 ? Math.max(0, r.gross - r.total) : 0);
      return { taxable: r.total - discount, discount, method: 'total - discount' };
    }
    if (layout === 'PRE_GST_AFTER_DISCOUNT') {
      const discount = r.gross > 0 ? Math.max(0, r.gross - r.total) : null;
      return { taxable: r.total, discount, method: 'line total is taxable' };
    }
    // UNCONFIRMED: use the most reliable figure we have, and say so.
    if (r.discount !== null && r.gross > 0) {
      return { taxable: r.gross - r.discount, discount: r.discount, method: 'unconfirmed: gross - discount' };
    }
    if (r.modelTaxable > 0) return { taxable: r.modelTaxable, discount: null, method: 'unconfirmed: model taxable' };
    return { taxable: r.total, discount: null, method: 'unconfirmed: line total' };
  });

  // --- Rounding: put any cent-level difference on the last line, so lines tie to the invoice ---
  if (headerTaxable > 0 && layout !== 'UNCONFIRMED') {
    const sumTaxable = out.reduce((s, l) => s + l.taxable, 0);
    const d = headerTaxable - sumTaxable;
    if (Math.abs(d) > 0 && Math.abs(d) <= tolerance(headerTaxable)) {
      const last = out[out.length - 1];
      last.taxable += d;
      if (last.discount !== null) last.discount -= d;
    }
  }

  // --- Final checks, shown to the reviewer ---
  const finalTaxable = out.reduce((s, l) => s + l.taxable, 0);
  if (layout === 'UNCONFIRMED') {
    warnings.push('Could not confirm how the line totals relate to the invoice totals. Line taxable values are estimates, please check them against the scan.');
  } else if (headerTaxable > 0 && !near(finalTaxable, headerTaxable, headerTaxable)) {
    warnings.push(`Line taxable values add up to ₹${r2(finalTaxable).toFixed(2)} but the invoice taxable amount is ₹${r2(headerTaxable).toFixed(2)}.`);
  }

  return {
    layout,
    lines: out.map((l) => ({ ...l, taxable: r2(l.taxable), discount: l.discount === null ? null : r2(l.discount) })),
    warnings,
  };
}
