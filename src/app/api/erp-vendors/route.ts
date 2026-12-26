import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/**
 * GET /api/erp-vendors?clientId=&q=  — searches the copy of the ERP vendor master.
 * Returns one line per ERP vendor per GSTIN (a vendor with two GSTINs shows twice), up to 30.
 * Read-only.
 */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const q = (req.nextUrl.searchParams.get('q') ?? '').trim();
  const requestedClientId = req.nextUrl.searchParams.get('clientId');
  const clientId = session.role !== 'SUPER_ADMIN' ? session.clientId : requestedClientId;
  if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });
  if (q.length < 2) return NextResponse.json({ vendors: [] }, { headers: { 'Cache-Control': 'no-store' } });

  const rows = await prisma.erpVendor.findMany({
    where: {
      clientId,
      OR: [
        { vendorName: { contains: q, mode: 'insensitive' } },
        { vendorCode: { contains: q, mode: 'insensitive' } },
        { gstins: { contains: q.toUpperCase() } },
      ],
    },
    orderBy: { vendorName: 'asc' },
    take: 30,
  });

  const vendors: { vendorCode: string; vendorName: string; gstin: string }[] = [];
  for (const r of rows) {
    const gstins = r.gstins ? r.gstins.split(',').filter(Boolean) : [];
    if (gstins.length === 0) vendors.push({ vendorCode: r.vendorCode, vendorName: r.vendorName, gstin: '' });
    for (const g of gstins) vendors.push({ vendorCode: r.vendorCode, vendorName: r.vendorName, gstin: g });
  }
  return NextResponse.json({ vendors: vendors.slice(0, 30) }, { headers: { 'Cache-Control': 'no-store' } });
}
