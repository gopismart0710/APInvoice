import ExcelJS from 'exceljs';
import type { MergedInvoice } from '@/lib/extraction';

/**
 * Reads the flat Excel layout used for Southern Automobiles Pvt Ltd: one row per item, with the
 * document number repeated on each row. Columns: Doc No., Doc Date, Challan No., Challan Date,
 * Party, Part No., Description, Bill Qty., Rate, Discount_per, Discount_amt, Category, Tax, Doc Amt.
 *
 * Rules, from the printed figures:
 *  - rate = Rate (before the line discount); discount = Discount_amt
 *  - taxable = Bill Qty x Rate, less Discount_amt
 *  - tax = the Tax column (18%); the document total = Doc Amt, printed once per document
 *  - the file has no vendor name or GSTIN, so the vendor is fixed for this layout
 *
 * Returns null when the workbook does not match this layout.
 */

const VENDOR_GSTIN = '33AAICS1871L1Z3';
const VENDOR_NAME = 'SOUTHERN AUTOMOBILES PVT LTD';
const BUYER_GSTIN = '33AAEFD2694M1Z7';

const money = (n: number) => (Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2);

function cellText(v: ExcelJS.CellValue): string {
  if (v && typeof v === 'object') {
    const o = v as unknown as Record<string, unknown>;
    if ('result' in o) return String(o.result ?? '').trim();
    if ('text' in o) return String(o.text ?? '').trim();
  }
  return String(v ?? '').trim();
}

function cellNumber(v: ExcelJS.CellValue): number {
  return Number(cellText(v).replace(/,/g, '')) || 0;
}

export async function parseSouthWorkbook(buffer: Buffer): Promise<MergedInvoice[] | null> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) return null;

  // Find the header row and map each column name to its column number.
  let headerRow = 0;
  let cols: Record<string, number> = {};
  for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
    const map: Record<string, number> = {};
    ws.getRow(r).eachCell((c, col) => {
      map[cellText(c.value).toLowerCase()] = col;
    });
    if (map['doc no.'] && map['part no.'] && map['bill qty.'] && map['rate'] && map['tax'] && map['doc amt.']) {
      headerRow = r;
      cols = map;
      break;
    }
  }
  if (!headerRow) return null;

  // Group rows by document number, keeping the order in the file.
  const groups = new Map<string, ExcelJS.Row[]>();
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const docNo = cellText(row.getCell(cols['doc no.']).value);
    const part = cellText(row.getCell(cols['part no.']).value);
    if (!docNo || !part) continue;
    if (!groups.has(docNo)) groups.set(docNo, []);
    groups.get(docNo)!.push(row);
  }
  if (groups.size === 0) return null;

  const invoices: MergedInvoice[] = [];
  for (const [docNo, rows] of groups) {
    const first = rows[0];
    const dateCell = first.getCell(cols['doc date']).value;
    let invoiceDate = cellText(dateCell);
    if (dateCell instanceof Date) {
      const pad = (n: number) => String(n).padStart(2, '0');
      invoiceDate = `${pad(dateCell.getUTCDate())}-${pad(dateCell.getUTCMonth() + 1)}-${dateCell.getUTCFullYear()}`;
    }

    const lineItems: MergedInvoice['lineItems'] = [];
    let taxableSum = 0;
    let taxSum = 0;
    for (const row of rows) {
      const qty = cellNumber(row.getCell(cols['bill qty.']).value);
      const rate = cellNumber(row.getCell(cols['rate']).value);
      const discAmt = cols['discount_amt'] ? cellNumber(row.getCell(cols['discount_amt']).value) : 0;
      const discPer = cols['discount_per'] ? cellNumber(row.getCell(cols['discount_per']).value) : 0;
      const tax = cellNumber(row.getCell(cols['tax']).value);
      const taxable = qty * rate - discAmt;
      taxableSum += taxable;
      taxSum += tax;
      lineItems.push({
        pageNumber: 1,
        vendorItemCode: cellText(row.getCell(cols['part no.']).value),
        description: cellText(row.getCell(cols['description']).value),
        hsn: '',
        qty: String(qty),
        rate: money(rate),
        mrp: '',
        taxable: money(taxable),
        discount: discAmt > 0.005 ? money(discAmt) : '',
        discountPercent: discPer ? String(discPer) : '',
        cdPercent: '',
        gstRate: '18',
        cgst: '0.00',
        sgst: '0.00',
        igst: '0.00',
        total: money(taxable + tax),
      });
    }

    invoices.push({
      invoiceNumber: docNo,
      invoiceDate,
      poNumber: '',
      vendorGstin: VENDOR_GSTIN,
      vendorName: VENDOR_NAME,
      buyerGstin: BUYER_GSTIN,
      billToAddress: '',
      shipToAddress: '',
      invoiceLevelDiscount: '',
      printedSubTotal: '',
      printedTotalQty: '',
      printedItemsTotal: '',
      taxableAmount: money(taxableSum),
      cgst: money(taxSum / 2),
      sgst: money(taxSum / 2),
      igst: '0.00',
      totalAmount: money(cellNumber(first.getCell(cols['doc amt.']).value)),
      lineItems,
      pageCount: 1,
      layout: 'excel-south',
      layoutWarnings: [],
    });
  }

  return invoices;
}
