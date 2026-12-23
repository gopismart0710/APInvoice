import ExcelJS from 'exceljs';
import type { MergedInvoice } from '@/lib/extraction';

/**
 * Reads the NEMA AUTO SPARES Excel invoice layout. The workbook has one sheet per invoice
 * (the sheet name is the invoice number). Each sheet has a header block, a line table
 * (S. No., Part Number, BATCH, Description, HSN, IGST%, Qty, MRP, SellingPrice, Value,
 * Discount %, Net value) and totals below it.
 *
 * Rules, all taken from the printed figures:
 *  - rate = SellingPrice, discount % = printed Discount % (per line)
 *  - taxable = Net value (Value less the line discount)
 *  - tax = IGST 18% (inter-state invoice), no invoice-level discount
 *
 * Returns null when the workbook does not match this layout, so the caller can refuse it.
 */

const LABEL_CELLS = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

function cellValue(v: ExcelJS.CellValue): unknown {
  if (v && typeof v === 'object' && 'result' in (v as object)) return (v as { result: unknown }).result;
  if (v && typeof v === 'object' && 'richText' in (v as object)) {
    return (v as { richText: { text: string }[] }).richText.map((t) => t.text).join('');
  }
  return v;
}

function money(n: number): string {
  return (Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2);
}

function dateText(v: unknown): string {
  if (v instanceof Date && !isNaN(v.getTime())) {
    const dd = String(v.getUTCDate()).padStart(2, '0');
    const mm = String(v.getUTCMonth() + 1).padStart(2, '0');
    return `${dd}-${mm}-${v.getUTCFullYear()}`;
  }
  return String(v ?? '').trim();
}

/** Finds the first non-empty cell to the right of a label, anywhere on the sheet. */
function valueAfter(rows: unknown[][], label: string): unknown {
  for (const row of rows) {
    for (let c = 0; c < row.length; c++) {
      if (LABEL_CELLS(row[c]) === label) {
        for (let k = c + 1; k < row.length; k++) {
          const v = row[k];
          if (v !== null && v !== undefined && String(v).trim() !== '') return v;
        }
      }
    }
  }
  return undefined;
}

/** Finds a money total printed in the label column (for example "SUB TOTAL"). */
function totalNamed(rows: unknown[][], label: string): number | null {
  for (const row of rows) {
    const idx = row.findIndex((v) => LABEL_CELLS(v) === label);
    if (idx >= 0) {
      const n = Number(row[row.length - 1]);
      if (!isNaN(n)) return n;
    }
  }
  return null;
}

export function parseNemaWorkbook(buffer: Buffer): Promise<MergedInvoice[] | null> {
  return parseAsync(buffer);
}

async function parseAsync(buffer: Buffer): Promise<MergedInvoice[] | null> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);

  const invoices: MergedInvoice[] = [];
  for (const sheet of wb.worksheets) {
    const rows: unknown[][] = [];
    sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      const values: unknown[] = [];
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        values[col - 1] = cellValue(cell.value);
      });
      rows[rowNumber - 1] = values;
    });
    const grid = rows.map((r) => r ?? []);

    // Header row of the line table.
    const headerIdx = grid.findIndex((r) => LABEL_CELLS(r[0]) === 's. no.' || LABEL_CELLS(r[0]) === 's.no.');
    if (headerIdx < 0) continue;

    const headers = grid[headerIdx].map((h) => String(h ?? '').replace(/\s+/g, '').toLowerCase());
    const col = (name: string) => headers.indexOf(name);
    const cPart = col('partnumber'), cDesc = col('description'), cHsn = col('hsn'), cQty = col('qty'),
      cMrp = col('mrp'), cSell = col('sellingprice'), cValue = col('value'), cDisc = col('discount%'),
      cNet = col('netvalue');
    if ([cPart, cDesc, cHsn, cQty, cSell, cValue, cDisc, cNet].some((c) => c < 0)) return null;

    const invoiceNumber = String(valueAfter(grid, 'invoice no:') ?? '').trim();
    if (!invoiceNumber) return null;
    const invoiceDate = dateText(valueAfter(grid, 'date:'));
    const buyerGstin = String(valueAfter(grid, 'gstin:') ?? '').trim().toUpperCase();

    // Vendor name and GSTIN come from the header block at the top of the sheet.
    const vendorName = String(grid[0]?.[0] ?? '').trim();
    let vendorGstin = '';
    for (const r of grid.slice(0, headerIdx)) {
      for (const v of r) {
        const m = /GST Registration No\.?:\s*([0-9A-Z]{15})/i.exec(String(v ?? ''));
        if (m) vendorGstin = m[1].toUpperCase();
      }
    }
    if (!vendorGstin) return null;

    const lineItems: MergedInvoice['lineItems'] = [];
    let netSum = 0;
    let igstSum = 0;
    for (const r of grid.slice(headerIdx + 1)) {
      const sNo = r[0];
      const part = String(r[cPart] ?? '').trim();
      if (typeof sNo !== 'number' || !part) continue;

      const qty = Number(r[cQty]) || 0;
      const sell = Number(r[cSell]) || 0;
      const value = Number(r[cValue]) || 0;
      const discFraction = Number(r[cDisc]) || 0;
      const net = Number(r[cNet]) || 0;
      const mrp = cMrp >= 0 ? Number(r[cMrp]) || 0 : 0;
      const discount = value - net;
      const igst = net * 0.18;

      netSum += net;
      igstSum += igst;
      lineItems.push({
        pageNumber: 1,
        vendorItemCode: part,
        description: String(r[cDesc] ?? '').trim(),
        hsn: String(r[cHsn] ?? '').trim(),
        qty: String(qty),
        rate: money(sell),
        mrp: mrp ? money(mrp) : '',
        taxable: money(net),
        discount: discount > 0.005 ? money(discount) : '',
        discountPercent: discFraction ? String(Math.round(discFraction * 10000) / 100) : '',
        cdPercent: '',
        gstRate: '18',
        cgst: '0.00',
        sgst: '0.00',
        igst: money(igst),
        total: money(net + igst),
      });
    }
    if (lineItems.length === 0) return null;

    const printedSub = totalNamed(grid, 'sub total');
    const finalTotal = totalNamed(grid, 'net amount(after round off)');
    const printedIgst = totalNamed(grid, 'igst @ 18%');

    invoices.push({
      invoiceNumber,
      invoiceDate,
      poNumber: '',
      vendorGstin,
      vendorName,
      buyerGstin,
      billToAddress: '',
      shipToAddress: '',
      invoiceLevelDiscount: '',
      amountInWords: '',
      printedSubTotal: money(printedSub ?? netSum),
      printedTotalQty: '',
      printedItemsTotal: '',
      taxableAmount: money(printedSub ?? netSum),
      cgst: '0.00',
      sgst: '0.00',
      igst: money(printedIgst ?? igstSum),
      totalAmount: money(finalTotal ?? (netSum + igstSum)),
      lineItems,
      pageCount: 1,
      layout: 'excel-nema',
      layoutWarnings: [],
    });
  }

  return invoices.length > 0 ? invoices : null;
}
