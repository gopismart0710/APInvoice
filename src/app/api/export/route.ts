import { NextRequest, NextResponse } from 'next/server';
import { buildInvoiceExcel } from '@/lib/excelExport';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/**
 * GET /api/export?invoiceId=...
 * Q5: Excel output, filename = invoice number.
 * Q11: only produces Excel when the client's outputMode includes it (EXCEL or BOTH) —
 * ERP push is handled separately (see /api/push-erp, to be built once a target ERP is picked).
 */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const invoiceId = req.nextUrl.searchParams.get('invoiceId');
  if (!invoiceId) return NextResponse.json({ error: 'invoiceId is required' }, { status: 400 });

  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });
  const invoice = await prisma.invoice.findUnique({ where: { id: invoiceId }, include: { client: true, vendor: true } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (session.role !== 'SUPER_ADMIN' && invoice.clientId !== session.clientId) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }

  if (invoice.client.outputMode === 'ERP') {
    return NextResponse.json({ error: 'This client is configured for ERP push only, not Excel export' }, { status: 400 });
  }

  if (invoice.status === 'PENDING_REVIEW') {
    return NextResponse.json({ error: 'Invoice is pending approval and cannot be exported yet' }, { status: 409 });
  }

  const isLocalVendor = invoice.vendor?.vendorType === 'LOCAL';

  // LOCAL vendors (non-OEM parts): every line must be matched to a PO line by hand.
  if (isLocalVendor) {
    const unmatchedPo = await prisma.lineItem.count({ where: { invoiceId, poLineId: null } });
    if (unmatchedPo > 0) {
      return NextResponse.json(
        { error: `${unmatchedPo} line(s) need a PO line matched before export. Open the invoice and match each line to its PO.` },
        { status: 409 },
      );
    }
  }

  // Block export while any line still needs a reviewer's decision on its item code.
  // Not applied to LOCAL vendors, whose lines are matched to PO lines instead.
  const openItemChecks = isLocalVendor ? 0 : await prisma.lineItem.count({
    where: {
      invoiceId,
      matched: false,
      matchStatus: { in: ['SUGGESTED_HIGH', 'SUGGESTED_LOW', 'ALERT_DESCRIPTION_MISMATCH', 'CHOOSE'] },
    },
  });
  if (openItemChecks > 0) {
    return NextResponse.json(
      { error: `${openItemChecks} line(s) need an item code confirmed before export. Open the invoice and confirm or choose each item.` },
      { status: 409 },
    );
  }

  const { filename, buffer } = await buildInvoiceExcel(invoiceId);

  await prisma.invoice.update({ where: { id: invoiceId }, data: { status: 'EXPORTED', exportedAt: invoice.exportedAt ?? new Date() } });
  // Exported = safely in the client's books; the scanned images are no longer needed.
  await prisma.invoicePage.deleteMany({ where: { invoiceId } }).catch(() => {});

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}
