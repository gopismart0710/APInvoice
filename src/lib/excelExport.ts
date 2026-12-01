import ExcelJS from 'exceljs';
import { prisma } from './prisma';

// Standard default columns (Q9) — used when a client has no custom columnMapping saved.
const STANDARD_COLUMNS: { header: string; key: string; width?: number }[] = [
  { header: 'Invoice No', key: 'invoiceNumber', width: 16 },
  { header: 'Sl No', key: 'slNo', width: 7 },
  { header: 'Page', key: 'pageNumber', width: 7 },
  { header: 'Invoice Date', key: 'invoiceDate', width: 12 },
  { header: 'PO No', key: 'poNumber', width: 14 },
  { header: 'Vendor Name', key: 'vendorName', width: 22 },
  { header: 'Vendor GSTIN', key: 'vendorGstin', width: 16 },
  { header: 'Bill To', key: 'billToAddress', width: 26 },
  { header: 'Ship To', key: 'shipToAddress', width: 26 },
  { header: 'Vendor Item Code', key: 'vendorItemCode', width: 16 },
  { header: 'Internal Part No', key: 'matchedInternalCode', width: 16 },
  { header: 'Description', key: 'description', width: 28 },
  { header: 'HSN', key: 'hsn', width: 10 },
  { header: 'Qty', key: 'qty', width: 8 },
  { header: 'Rate', key: 'rate', width: 10 },
  { header: 'MRP', key: 'mrp', width: 10 },
  { header: 'Discount', key: 'discount', width: 10 },
  { header: 'Taxable', key: 'taxable', width: 12 },
  { header: 'GST %', key: 'gstRate', width: 8 },
  { header: 'CGST', key: 'cgst', width: 10 },
  { header: 'SGST', key: 'sgst', width: 10 },
  { header: 'IGST', key: 'igst', width: 10 },
  { header: 'Line Total (Excl. GST)', key: 'total', width: 14 },
  { header: 'Line Total (Incl. GST)', key: 'totalInclGst', width: 14 },
];

function num(v: string | null | undefined): number {
  const n = parseFloat((v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Most vendor invoices only print GST once, as an invoice-level (or HSN-wise) summary —
 * NOT split per line — so extraction deliberately leaves per-line gstRate/cgst/sgst/igst
 * at "0" in that case rather than inventing a split (see extraction.ts). That made the
 * Excel export look like tax wasn't "captured" at all, even though the invoice-level
 * figures were saved correctly. Rather than surface a separate, confusing set of
 * "Invoice ..." columns, we back-calculate each line's share of the invoice-level GST
 * here, proportional to its share of the invoice's total taxable amount, and fold it
 * into the same CGST/SGST/IGST/GST% columns — so every invoice reconciles using one
 * consistent set of columns, whether the vendor printed GST per line or only as a
 * summary. Lines that DO already carry genuine printed per-line GST are left untouched.
 * Rounding is corrected on the last line so the column sums exactly match the invoice's
 * own printed CGST/SGST/IGST totals.
 */
function allocateLineGst(
  invoice: { taxableAmount: string | null; cgst: string | null; sgst: string | null; igst: string | null },
  lineItems: { taxable: string | null; cgst: string | null; sgst: string | null; igst: string | null; gstRate: string | null }[],
) {
  const hasPerLineGst = lineItems.some((li) => num(li.cgst) > 0 || num(li.sgst) > 0 || num(li.igst) > 0);
  const invCgst = num(invoice.cgst);
  const invSgst = num(invoice.sgst);
  const invIgst = num(invoice.igst);
  const sumTaxable = lineItems.reduce((sum, li) => sum + num(li.taxable), 0);

  if (hasPerLineGst || sumTaxable <= 0 || (invCgst <= 0 && invSgst <= 0 && invIgst <= 0)) {
    // Nothing to back-calculate — either genuine per-line GST already exists, or there's
    // no invoice-level GST to allocate at all.
    return lineItems.map((li) => ({
      cgst: num(li.cgst),
      sgst: num(li.sgst),
      igst: num(li.igst),
      gstRate: Math.round(num(li.gstRate)),
    }));
  }

  let runningCgst = 0;
  let runningSgst = 0;
  let runningIgst = 0;
  return lineItems.map((li, idx) => {
    const isLast = idx === lineItems.length - 1;
    const share = num(li.taxable) / sumTaxable;
    const cgst = isLast ? round2(invCgst - runningCgst) : round2(invCgst * share);
    const sgst = isLast ? round2(invSgst - runningSgst) : round2(invSgst * share);
    const igst = isLast ? round2(invIgst - runningIgst) : round2(invIgst * share);
    runningCgst += cgst;
    runningSgst += sgst;
    runningIgst += igst;
    const taxable = num(li.taxable);
    const gstRate = taxable > 0 ? Math.round(((cgst + sgst + igst) / taxable) * 100) : 0;
    return { cgst, sgst, igst, gstRate };
  });
}

/**
 * Builds the invoice's Excel export, one row per line item, using the client's
 * admin-configured column mapping if set (Q9), else the standard default (Q5).
 * Filename convention: invoice number (Q5).
 */
export async function buildInvoiceExcel(invoiceId: string): Promise<{ filename: string; buffer: Buffer }> {
  const invoice = await prisma.invoice.findUniqueOrThrow({
    where: { id: invoiceId },
    include: { lineItems: { orderBy: [{ lineNo: 'asc' }, { id: 'asc' }] }, client: true, vendor: true },
  });

  const columns: { header: string; key: string; width?: number }[] =
    (invoice.client.columnMapping as typeof STANDARD_COLUMNS | null) ?? STANDARD_COLUMNS;

  // These columns hold genuinely numeric data — written as JS numbers below so Excel
  // treats them as numbers (right-aligned, usable in SUM()/formulas), not as text.
  // GST % is a whole-number rate (e.g. 18, not 18.00), so it gets its own format.
  const NUMERIC_KEYS = new Set([
    'qty', 'rate', 'mrp', 'discount', 'taxable', 'cgst', 'sgst', 'igst', 'total', 'totalInclGst',
  ]);

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Invoice');
  sheet.columns = columns.map((c) => ({
    header: c.header,
    key: c.key,
    width: c.width ?? 14,
    style: c.key === 'gstRate' ? { numFmt: '0' } : NUMERIC_KEYS.has(c.key) ? { numFmt: '#,##0.00' } : undefined,
  }));
  sheet.getRow(1).font = { bold: true };

  const allocated = allocateLineGst(invoice, invoice.lineItems);

  invoice.lineItems.forEach((li: (typeof invoice.lineItems)[number], idx: number) => {
    const { cgst, sgst, igst, gstRate } = allocated[idx];
    const taxable = num(li.taxable);
    sheet.addRow({
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.invoiceDate,
      poNumber: invoice.poNumber,
      vendorName: invoice.vendor?.name ?? '',
      vendorGstin: invoice.vendorGstin,
      billToAddress: invoice.billToAddress,
      shipToAddress: invoice.shipToAddress,
      slNo: li.lineNo ?? idx + 1,
      pageNumber: li.pageNumber,
      vendorItemCode: li.vendorItemCode,
      matchedInternalCode: li.matchedInternalCode ?? '',
      description: li.description,
      hsn: li.hsn,
      qty: num(li.qty),
      rate: num(li.rate),
      mrp: num(li.mrp),
      discount: num(li.discount),
      taxable,
      gstRate,
      cgst,
      sgst,
      igst,
      total: num(li.total),
      totalInclGst: round2(taxable + cgst + sgst + igst),
    });
  });

  // Invoice-level summary — a discount some vendors apply doesn't change the tax
  // calculation at all (GST is charged on the pre-discount taxable value; the discount
  // only reduces what's finally payable), so it can't be folded into the per-line rows
  // above without being misleading. Instead it's shown once, in a small summary block
  // after the line items, the same way it's laid out on the paper invoice itself —
  // Taxable Amount + CGST + SGST + IGST − Discount = Grand Total (matches the invoice's
  // own printed total, and the dashboard's total).
  //
  // Taxable Amount and Grand Total are computed from the line items and discount rather
  // than trusted from Gemini's own separately-OCR'd invoice.taxableAmount/totalAmount
  // fields — those are read off a different spot on the page than the line-item table,
  // so an OCR slip there (e.g. a misread digit) can silently disagree with the line
  // items even though the lines themselves are correct. Summing the lines (which the
  // user can already verify row by row) is the more reliable source of truth. CGST/SGST
  // /IGST are kept from the invoice-level OCR since those are usually printed as their
  // own clean total line and match reliably in practice.
  const sumLineTaxable = round2(
    invoice.lineItems.reduce((sum: number, li: (typeof invoice.lineItems)[number]) => sum + num(li.taxable), 0),
  );
  const discount = num(invoice.invoiceLevelDiscount);
  const cgstTotal = num(invoice.cgst);
  const sgstTotal = num(invoice.sgst);
  const igstTotal = num(invoice.igst);
  const computedTaxableAmount = round2(sumLineTaxable - discount);
  const computedGrandTotal = round2(computedTaxableAmount + cgstTotal + sgstTotal + igstTotal);

  sheet.addRow({});
  const summaryRows: [string, number][] = [
    ['Taxable Amount', computedTaxableAmount],
    ['CGST', cgstTotal],
    ['SGST', sgstTotal],
    ['IGST', igstTotal],
    ['Discount', discount],
    ['Grand Total', computedGrandTotal],
  ];
  for (const [label, value] of summaryRows) {
    const row = sheet.addRow({ description: label, total: value });
    if (label === 'Grand Total') row.font = { bold: true };
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  const safeInvoiceNumber = invoice.invoiceNumber.replace(/[\\/:*?"<>|]/g, '-');

  return { filename: `${safeInvoiceNumber}.xlsx`, buffer: Buffer.from(arrayBuffer) };
}
