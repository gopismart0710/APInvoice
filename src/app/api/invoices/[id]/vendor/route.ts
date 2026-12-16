import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/**
 * PUT /api/invoices/:id/vendor — body: { vendorId }
 * Sets the vendor on an invoice that could not be given a vendor from its GSTIN (for example the
 * Southern Automobiles Excel layout, which has no vendor name or GSTIN). The vendor must belong to
 * the same client. Not allowed once the invoice is exported.
 */
export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });

  const invoice = await prisma.invoice.findUnique({ where: { id: params.id } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (session.role !== 'SUPER_ADMIN' && invoice.clientId !== session.clientId) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }
  if (invoice.status === 'EXPORTED') {
    return NextResponse.json({ error: 'Invoice already exported' }, { status: 409 });
  }

  const body = await req.json().catch(() => ({}));
  const vendorId = String(body.vendorId ?? '').trim();
  if (!vendorId) return NextResponse.json({ error: 'vendorId is required' }, { status: 400 });

  const vendor = await prisma.vendor.findFirst({ where: { id: vendorId, clientId: invoice.clientId } });
  if (!vendor) return NextResponse.json({ error: 'Vendor not found for this client' }, { status: 404 });

  const updated = await prisma.invoice.update({
    where: { id: invoice.id },
    data: { vendorId: vendor.id, vendorGstin: vendor.gstin },
    include: { vendor: true, lineItems: { orderBy: { id: 'asc' } } },
  });
  return NextResponse.json({ invoice: updated });
}
