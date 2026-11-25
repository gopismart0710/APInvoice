import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/**
 * POST /api/vendors/:id/local
 * Marks a vendor as LOCAL (no OEM part numbers): its lines are matched to Dhanam PO lines by hand.
 * Vendors are not sent to Dhanam: Dhanam's vendor master is pulled from Dhanam (POST /api/po/sync).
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
  const updated = await prisma.vendor.update({
    where: { id: vendor.id },
    data: { vendorType: 'LOCAL', markedBy: session.email, markedAt: new Date() },
  });
  return NextResponse.json({ vendor: updated });
}
