import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { remainingOnPoLine } from '@/lib/po-remaining';
import { num } from '@/lib/dhanam';

async function freshInvoice(id: string) {
  return prisma.invoice.findUnique({ where: { id }, include: { lineItems: { orderBy: { id: 'asc' } }, vendor: true } });
}

/**
 * POST /api/invoices/:id/lines/:lineId/po-match   body: { poLineId }
 * DELETE same URL: unlinks the PO line.
 *
 * Rules (no tolerance):
 *  - the PO line must belong to this invoice's vendor and client
 *  - the rate must be equal to the PO rate (to the paisa)
 *  - the invoice quantity must not be more than the quantity still open on the PO line
 */
export async function POST(req: NextRequest, { params }: { params: { id: string; lineId: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const poLineId = typeof body.poLineId === 'string' ? body.poLineId : '';
  if (!poLineId) return NextResponse.json({ error: 'poLineId is required' }, { status: 400 });

  const invoice = await prisma.invoice.findUnique({ where: { id: params.id }, include: { vendor: true } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (session.role !== 'SUPER_ADMIN' && invoice.clientId !== session.clientId) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }
  if (invoice.status === 'EXPORTED') return NextResponse.json({ error: 'Invoice already exported' }, { status: 409 });
  const line = await prisma.lineItem.findFirst({ where: { id: params.lineId, invoiceId: invoice.id } });
  if (!line) return NextResponse.json({ error: 'Line not found' }, { status: 404 });

  const r = await remainingOnPoLine(poLineId, line.id);
  if (!r) return NextResponse.json({ error: 'PO line not found. Sync POs and try again.' }, { status: 404 });
  const { poLine, remaining } = r;
  if (poLine.purchaseOrder.clientId !== invoice.clientId || poLine.purchaseOrder.vendorCode !== invoice.vendor?.vendorCode) {
    return NextResponse.json({ error: 'This PO line belongs to a different vendor' }, { status: 409 });
  }
  if (Math.round(num(line.rate) * 100) !== Math.round(num(poLine.rate) * 100)) {
    return NextResponse.json({ error: `Rate mismatch: invoice ${line.rate}, PO ${poLine.rate}. Rates must match exactly.` }, { status: 409 });
  }
  if (num(line.qty) > remaining) {
    return NextResponse.json({ error: `Quantity ${line.qty} is more than the ${remaining} still open on PO ${poLine.purchaseOrder.poNumber} line ${poLine.poLineNo}.` }, { status: 409 });
  }

  const updated = await prisma.lineItem.update({
    where: { id: line.id },
    data: {
      poLineId: poLine.id,
      matched: true,
      matchStatus: 'PO_MATCHED',
      matchReason: `Matched to PO ${poLine.purchaseOrder.poNumber}, line ${poLine.poLineNo}`,
      matchedInternalCode: null,
    },
  });
  return NextResponse.json({ line: updated, invoice: await freshInvoice(invoice.id) });
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string; lineId: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });
  const invoice = await prisma.invoice.findUnique({ where: { id: params.id } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (session.role !== 'SUPER_ADMIN' && invoice.clientId !== session.clientId) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }
  if (invoice.status === 'EXPORTED') return NextResponse.json({ error: 'Invoice already exported' }, { status: 409 });
  const line = await prisma.lineItem.findFirst({ where: { id: params.lineId, invoiceId: invoice.id } });
  if (!line) return NextResponse.json({ error: 'Line not found' }, { status: 404 });
  const updated = await prisma.lineItem.update({
    where: { id: line.id },
    data: { poLineId: null, matched: false, matchStatus: null, matchReason: null },
  });
  return NextResponse.json({ line: updated, invoice: await freshInvoice(invoice.id) });
}
