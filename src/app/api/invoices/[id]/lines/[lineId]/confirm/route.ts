import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { canActOn } from '@/lib/invoice-access';

/**
 * POST /api/invoices/:id/lines/:lineId/confirm
 * body: { internalCode: string, internalDesc?: string }
 *
 * The reviewer confirms (or chooses) the internal item code for one invoice line. The
 * confirmed pairing is also saved to the item master, so the same vendor code matches
 * automatically next time.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string; lineId: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });

  const invoice = await prisma.invoice.findUnique({ where: { id: params.id } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (!canActOn(session, invoice)) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }
  if (invoice.status === 'EXPORTED') {
    return NextResponse.json({ error: 'Invoice already exported' }, { status: 409 });
  }

  const line = await prisma.lineItem.findUnique({ where: { id: params.lineId } });
  if (!line || line.invoiceId !== invoice.id) {
    return NextResponse.json({ error: 'Line not found on this invoice' }, { status: 404 });
  }

  const body = await req.json().catch(() => ({}));
  const internalCode = String(body.internalCode ?? '').trim();
  if (!internalCode) return NextResponse.json({ error: 'internalCode is required' }, { status: 400 });

  // The code must exist in this client's item master.
  const master = await prisma.itemMaster.findFirst({
    where: { clientId: invoice.clientId, internalCode },
  });
  if (!master) return NextResponse.json({ error: `Item code ${internalCode} is not in this client's item master` }, { status: 400 });

  const vendorCode = (line.vendorItemCode || '').trim();
  const internalDesc = String(body.internalDesc ?? master.internalDesc);

  const updated = await prisma.lineItem.update({
    where: { id: line.id },
    data: {
      matched: true,
      matchedInternalCode: internalCode,
      matchStatus: 'CONFIRMED',
      matchReason: 'Confirmed by reviewer',
      matchOptions: undefined,
    },
  });

  // Remember the pairing so the same vendor code matches next time.
  if (vendorCode) {
    await prisma.itemMaster.upsert({
      where: { clientId_matchAttribute: { clientId: invoice.clientId, matchAttribute: vendorCode } },
      update: { internalCode, internalDesc },
      create: { clientId: invoice.clientId, matchAttribute: vendorCode, internalCode, internalDesc },
    });
  }

  const full = await prisma.invoice.findUnique({
    where: { id: invoice.id },
    include: { lineItems: { orderBy: { id: 'asc' } }, vendor: true },
  });
  return NextResponse.json({ line: updated, invoice: full });
}
