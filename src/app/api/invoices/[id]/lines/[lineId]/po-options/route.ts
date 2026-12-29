import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { canSeeInvoice } from '@/lib/invoice-access';
import { remainingOnPoLine } from '@/lib/po-remaining';
import { num } from '@/lib/dhanam';

/**
 * GET /api/invoices/:id/lines/:lineId/po-options
 * Open PO lines for the invoice's vendor, with the quantity still open on each.
 * Also returns the line's qty and rate so the reviewer can compare them.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string; lineId: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });

  const invoice = await prisma.invoice.findUnique({ where: { id: params.id }, include: { vendor: true } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (!canSeeInvoice(session, invoice)) {
    return NextResponse.json({ error: 'Not authorized for this invoice' }, { status: 403 });
  }
  const line = await prisma.lineItem.findFirst({ where: { id: params.lineId, invoiceId: invoice.id } });
  if (!line) return NextResponse.json({ error: 'Line not found' }, { status: 404 });
  if (!invoice.vendor?.vendorCode) return NextResponse.json({ error: 'This vendor has no ERP vendor code yet. Mark it as local first.' }, { status: 400 });

  const lines = await prisma.purchaseOrderLine.findMany({
    where: { purchaseOrder: { clientId: invoice.clientId, vendorCode: invoice.vendor.vendorCode } },
    include: { purchaseOrder: true },
    orderBy: [{ purchaseOrder: { poNumber: 'asc' } }, { poLineNo: 'asc' }],
  });

  const options = [];
  for (const pl of lines) {
    const r = await remainingOnPoLine(pl.id, line.id);
    if (!r || r.remaining <= 0) continue;
    options.push({
      poLineId: pl.id,
      poNumber: pl.purchaseOrder.poNumber,
      poDate: pl.purchaseOrder.poDate,
      poLineNo: pl.poLineNo,
      itemDescription: pl.itemDescription,
      uom: pl.uom,
      rate: pl.rate,
      openQty: r.remaining,
    });
  }

  return NextResponse.json({
    line: { id: line.id, description: line.description, qty: line.qty, rate: line.rate, poLineId: line.poLineId },
    options,
    qtyNumber: num(line.qty),
  });
}
