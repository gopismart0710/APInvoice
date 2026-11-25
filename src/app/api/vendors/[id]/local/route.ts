import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { dhanamFetch } from '@/lib/dhanam';

/**
 * POST /api/vendors/:id/local
 * Marks a vendor as a LOCAL (non-OEM) vendor, so its lines are matched to PO lines by hand,
 * then sends the vendor to Dhanam's vendor master API.
 */
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });

  const vendor = await prisma.vendor.findUnique({ where: { id: params.id } });
  if (!vendor) return NextResponse.json({ error: 'Vendor not found' }, { status: 404 });
  if (session.role !== 'SUPER_ADMIN' && vendor.clientId !== session.clientId) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }

  const markedAt = new Date();
  await prisma.vendor.update({
    where: { id: vendor.id },
    data: { vendorType: 'LOCAL', markedBy: session.email, markedAt },
  });

  const body = {
    vendor: {
      tinvoiceVendorId: vendor.id,
      vendorName: vendor.name,
      gstin: vendor.gstin,
      address: null,
      vendorCode: vendor.vendorCode ?? null,
      vendorType: 'LOCAL',
      partNoAvailable: false,
      matchMode: 'PO_MANUAL',
      markedBy: session.email,
      markedAt: markedAt.toISOString(),
    },
  };

  try {
    const { status, data } = await dhanamFetch('/api/vendors/local', { method: 'POST', body });
    if (status === 200 || status === 409) {
      const code = data?.vendorCode ?? vendor.vendorCode ?? null;
      const updated = await prisma.vendor.update({
        where: { id: vendor.id },
        data: { vendorCode: code, erpSentAt: new Date(), erpStatus: status === 409 ? 'EXISTS' : 'ACCEPTED' },
      });
      return NextResponse.json({ vendor: updated });
    }
    await prisma.vendor.update({ where: { id: vendor.id }, data: { erpStatus: `FAILED ${status}` } });
    return NextResponse.json({ error: 'Dhanam rejected the vendor', detail: data }, { status: 502 });
  } catch (e) {
    await prisma.vendor.update({ where: { id: vendor.id }, data: { erpStatus: 'NOT SENT' } });
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not reach Dhanam API' }, { status: 502 });
  }
}
