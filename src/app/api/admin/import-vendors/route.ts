import { NextRequest, NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/**
 * POST /api/admin/import-vendors
 * body: { clientId, base64, mimeType }
 *
 * Parses an uploaded Vendor Master spreadsheet (first sheet, first row = headers) and
 * bulk-upserts into Vendor, keyed on (clientId, gstin) — the "Excel upload" path onto
 * the existing /api/vendors upsert logic. Accepted header names (case-insensitive,
 * first match wins): GSTIN, Vendor Name / Name, Vendor Code (optional).
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'SUPER_ADMIN' && session.role !== 'CLIENT_ADMIN')) {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }

  const body = await req.json();
  const clientId = session.role === 'CLIENT_ADMIN' ? session.clientId : body.clientId;
  const { base64 } = body;
  if (!clientId || !base64) {
    return NextResponse.json({ error: 'clientId and base64 file are required' }, { status: 400 });
  }

  try {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(base64, 'base64') as any);
    const sheet = workbook.worksheets[0];
    if (!sheet) return NextResponse.json({ error: 'No sheet found in file' }, { status: 400 });

    const headerRow = sheet.getRow(1);
    const colIndex: Record<string, number> = {};
    headerRow.eachCell((cell, colNumber) => {
      const h = String(cell.value ?? '').trim().toLowerCase();
      if (h === 'gstin') colIndex.gstin = colNumber;
      else if (['vendor name', 'name'].includes(h)) colIndex.name = colNumber;
      else if (['vendor code', 'code'].includes(h)) colIndex.vendorCode = colNumber;
    });
    if (!colIndex.gstin || !colIndex.name) {
      return NextResponse.json({ error: 'Could not find "GSTIN" and "Vendor Name" columns in the file' }, { status: 400 });
    }

    const rows: { gstin: string; name: string; vendorCode?: string }[] = [];
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const gstin = String(row.getCell(colIndex.gstin).value ?? '').trim().toUpperCase();
      const name = String(row.getCell(colIndex.name).value ?? '').trim();
      const vendorCode = colIndex.vendorCode ? String(row.getCell(colIndex.vendorCode).value ?? '').trim() : undefined;
      if (gstin && name) rows.push({ gstin, name, vendorCode: vendorCode || undefined });
    });

    if (rows.length === 0) {
      return NextResponse.json({ error: 'No valid rows found (need both a GSTIN and a vendor name)' }, { status: 400 });
    }

    const results = await Promise.all(
      rows.map((r) =>
        prisma.vendor.upsert({
          where: { clientId_gstin: { clientId, gstin: r.gstin } },
          update: { name: r.name, vendorCode: r.vendorCode },
          create: { clientId, gstin: r.gstin, name: r.name, vendorCode: r.vendorCode },
        }),
      ),
    );

    return NextResponse.json({ upserted: results.length });
  } catch (err) {
    console.error('[import-vendors]', err);
    return NextResponse.json({ error: 'Failed to parse/import file', detail: String(err) }, { status: 500 });
  }
}
