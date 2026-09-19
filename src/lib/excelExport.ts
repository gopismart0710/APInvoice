import ExcelJS from 'exceljs';
import { prisma } from './prisma';

// Standard default columns (Q9) — used when a client has no custom columnMapping saved.
const STANDARD_COLUMNS: { header: string; key: string; width?: number }[] = [
  { header: 'Invoice No', key: 'invoiceNumber', width: 16 },
  { header: 'Invoice Date', key: 'invoiceDate', width: 12 },
  { header: 'PO No', key: 'poNumber', width: 14 },
  { header: 'Vendor Name', key: 'vendorName', width: 22 },
  { header: 'Vendor GSTIN', key: 'vendorGstin', width: 16 },
  { header: 'Vendor Item Code', key: 'vendorItemCode', width: 16 },
  { header: 'Internal Code', key: 'matchedInternalCode', width: 16 },
  { header: 'Description', key: 'description', width: 28 },
  { header: 'HSN', key: 'hsn', width: 10 },
  { header: 'Qty', key: 'qty', width: 8 },
  { header: 'Rate', key: 'rate', width: 10 },
  { header: 'Discount', key: 'discount', width: 10 },
  { header: 'Taxable', key: 'taxable', width: 12 },
  { header: 'GST %', key: 'gstRate', width: 8 },
  { header: 'CGST', key: 'cgst', width: 10 },
  { header: 'SGST', key: 'sgst', width: 10 },
  { header: 'IGST', key: 'igst', width: 10 },
  { header: 'Line Total', key: 'total', width: 12 },
];

/**
 * Builds the invoice's Excel export, one row per line item, using the client's
 * admin-configured column mapping if set (Q9), else the standard default (Q5).
 * Filename convention: invoice number (Q5).
 */
export async function buildInvoiceExcel(invoiceId: string): Promise<{ filename: string; buffer: Buffer }> {
  const invoice = await prisma.invoice.findUniqueOrThrow({
    where: { id: invoiceId },
    include: { lineItems: true, client: true, vendor: true },
  });

  const columns: { header: string; key: string; width?: number }[] =
    (invoice.client.columnMapping as typeof STANDARD_COLUMNS | null) ?? STANDARD_COLUMNS;

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Invoice');
  sheet.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 14 }));
  sheet.getRow(1).font = { bold: true };

  for (const li of invoice.lineItems) {
    sheet.addRow({
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.invoiceDate,
      poNumber: invoice.poNumber,
      vendorName: invoice.vendor?.name ?? '',
      vendorGstin: invoice.vendorGstin,
      vendorItemCode: li.vendorItemCode,
      matchedInternalCode: li.matchedInternalCode ?? '(unmatched)',
      description: li.description,
      hsn: li.hsn,
      qty: li.qty,
      rate: li.rate,
      discount: li.discount,
      taxable: li.taxable,
      gstRate: li.gstRate,
      cgst: li.cgst,
      sgst: li.sgst,
      igst: li.igst,
      total: li.total,
    });
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  const safeInvoiceNumber = invoice.invoiceNumber.replace(/[\\/:*?"<>|]/g, '-');

  return { filename: `${safeInvoiceNumber}.xlsx`, buffer: Buffer.from(arrayBuffer) };
}
