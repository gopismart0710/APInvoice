import { NextRequest, NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/**
 * POST /api/admin/import-items
 * body: { clientId, base64, mimeType }
 *
 * Parses an uploaded Item Master spreadsheet (first sheet, first row = headers) and
 * bulk-upserts into ItemMaster, keyed on (clientId, matchAttribute) — this is the
 * "Excel upload" path onto the existing /api/items upsert logic. Accepted header names
 * (case-insensitive, first match wins): Part No / Match Attribute / Vendor Item Code,
 * Internal Code / Internal Part No, Description / Internal Description.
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
      if (['part no', 'match attribute', 'vendor item code', 'item code'].includes(h)) colIndex.matchAttribute = colNumber;
      else if (['internal code', 'internal part no', 'internal part number'].includes(h)) colIndex.internalCode = colNumber;
      else if (['description', 'internal description', 'internal desc'].includes(h)) colIndex.internalDesc = colNumber;
    });
    if (!colIndex.matchAttribute || !colIndex.internalCode) {
      return NextResponse.json(
        { error: 'Could not find "Part No"/"Match Attribute" and "Internal Code" columns in the file' },
        { status: 400 },
      );
    }

    const rows: { matchAttribute: string; internalCode: string; internalDesc: string }[] = [];
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const matchAttribute = String(row.getCell(colIndex.matchAttribute).value ?? '').trim();
      const internalCode = String(row.getCell(colIndex.internalCode).value ?? '').trim();
      const internalDesc = colIndex.internalDesc ? String(row.getCell(colIndex.internalDesc).value ?? '').trim() : '';
      if (matchAttribute && internalCode) rows.push({ matchAttribute, internalCode, internalDesc });
    });

    if (rows.length === 0) {
      return NextResponse.json({ error: 'No valid rows found (need both a part no and an internal code)' }, { status: 400 });
    }

    const results = await Promise.all(
      rows.map((r) =>
        prisma.itemMaster.upsert({
          where: { clientId_matchAttribute: { clientId, matchAttribute: r.matchAttribute } },
          update: { internalCode: r.internalCode, internalDesc: r.internalDesc },
          create: { clientId, matchAttribute: r.matchAttribute, internalCode: r.internalCode, internalDesc: r.internalDesc },
        }),
      ),
    );

    return NextResponse.json({ upserted: results.length });
  } catch (err) {
    console.error('[import-items]', err);
    return NextResponse.json({ error: 'Failed to parse/import file', detail: String(err) }, { status: 500 });
  }
}
