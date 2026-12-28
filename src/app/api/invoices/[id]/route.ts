import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { canActOn } from '@/lib/invoice-access';

/**
 * DELETE /api/invoices/:id
 * Only allowed once an invoice has been EXPORTED (already safely in the client's
 * books/Excel/ERP) or REJECTED (the client has decided not to use it) — deleting anything earlier in the workflow risks losing
 * data that hasn't been captured anywhere else yet. CLIENT_STAFF can only delete their
 * own client's invoices; SUPER_ADMIN can delete any.
 */
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });

  const invoice = await prisma.invoice.findUnique({ where: { id: params.id } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });

  if (!canActOn(session, invoice)) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }
  if (invoice.status !== 'EXPORTED' && invoice.status !== 'REJECTED') {
    return NextResponse.json(
      { error: 'Only exported or rejected invoices can be deleted — export or reject it first' },
      { status: 409 },
    );
  }

  await prisma.invoicePage.deleteMany({ where: { invoiceId: params.id } });
  await prisma.lineItem.deleteMany({ where: { invoiceId: params.id } });
  await prisma.invoice.delete({ where: { id: params.id } });

  return NextResponse.json({ ok: true });
}
