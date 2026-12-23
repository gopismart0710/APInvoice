// Vendor rules: reading rules for specific sellers, matched by GSTIN. A client's own list lives in the
// database (set from its admin portal). Until a client saves its own list, these built-in defaults apply.

export interface VendorRuleSpec {
  gstin: string;
  name: string;
  hint: string;                     // text added to the prompt when this GSTIN is printed in the PDF
  firstCopyOnly: boolean;           // read only the ORIGINAL copy of a PDF that prints several copies
  noHeaderDiscount: boolean;        // ignore any invoice-level discount the reader returns
  linesFromPrintedTaxable: boolean; // the printed Taxable Value is the line total; per-line discount columns are dropped
}

// Layout rules for invoices from GRG Global Ventures (Mobis parts, seller GSTIN below). They are added
// to the prompt only when this GSTIN is printed in the PDF, so other vendors are not affected.
export const GRG_GSTIN = '33AAEFC3377J1ZG';
export const GRG_HINT = `This invoice is from GRG Global Ventures (seller GSTIN 33AAEFC3377J1ZG, Mobis parts). Apply these rules:
- invoiceNumber: the value printed next to "Invoice No" (for example "S4DAAIJ05468"), letters and digits exactly as printed. Never the "PR ..." reference or the "Sales No".
- vendorName: GRG GLOBAL VENTURES. vendorGstin: 33AAEFC3377J1ZG, the GSTIN labelled "DLR GSTN NO".
- buyerGstin: the GSTIN labelled "GSTN NO" beside "Customer Name" (33AAEFD2694M1Z7 on this invoice). Never the seller's GSTIN.
- invoiceLevelDiscount: must be "" for this invoice: its totals block prints no discount. The B.D/C % and A.D/C % columns are per line and already inside the taxable value: never add them up.
- Line amounts: taxable = the printed "Taxable Value" column of the row. rate = taxable ÷ qty. Never use the MRP column or the "Aft D/C MRP" column as the rate or the taxable amount.
- Part number: part numbers have no spaces. If a space or a line break splits the printed part number (e.g. "437944N 100"), return it with the spaces removed ("437944N100").
- The PDF may print ORIGINAL, DUPLICATE, TRIPLICATE and QUADRUPLICATE copies. Read only the ORIGINAL copy.`;


export const DEFAULT_VENDOR_RULES: VendorRuleSpec[] = [
  { gstin: GRG_GSTIN, name: 'GRG Global Ventures (Mobis parts)', hint: GRG_HINT, firstCopyOnly: true, noHeaderDiscount: true, linesFromPrintedTaxable: true },
  { gstin: '27AAACB7066L1ZE', name: 'Force Motors', hint: '', firstCopyOnly: false, noHeaderDiscount: true, linesFromPrintedTaxable: false },
];

const normGstin = (g: string | null | undefined): string => (g ?? '').replace(/\s/g, '').toUpperCase();

export function findVendorRule(rules: VendorRuleSpec[], gstin: string | null | undefined): VendorRuleSpec | undefined {
  const g = normGstin(gstin);
  return g ? rules.find((r) => normGstin(r.gstin) === g) : undefined;
}

/** Rules whose GSTIN is printed in the PDF's text (spaces ignored). */
export function matchedVendorRules(rules: VendorRuleSpec[], copyTexts: string[]): VendorRuleSpec[] {
  return rules.filter((r) => copyTexts.some((t) => t.replace(/\s+/g, '').includes(r.gstin)));
}

/** Rules saved by the client, or the built-in defaults when it has saved none. */
export function vendorRulesFromRows(rows: VendorRuleSpec[]): VendorRuleSpec[] {
  if (rows.length === 0) return DEFAULT_VENDOR_RULES;
  return rows.map((r) => ({
    gstin: r.gstin, name: r.name, hint: r.hint ?? '', firstCopyOnly: !!r.firstCopyOnly,
    noHeaderDiscount: !!r.noHeaderDiscount, linesFromPrintedTaxable: !!r.linesFromPrintedTaxable,
  }));
}
