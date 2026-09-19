import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

/**
 * Vendor master CRUD (Q12). Bulk upsert, deduped on GSTIN (clientId+gstin unique).
 * body: { clientId, vendors: [{ gstin, name, vendorCode?, uniqueAttribute? }] }
 */
export async function POST(req: NextRequest) {
  const { clientId, vendors } = await req.json();
  if (!clientId || !Array.isArray(vendors)) {
    return NextResponse.json({ error: 'clientId and vendors[] are required' }, { status: 400 });
  }

  const results = await Promise.all(
    vendors.map((v: { gstin: string; name: string; vendorCode?: string; uniqueAttribute?: string }) =>
      prisma.vendor.upsert({
        where: { clientId_gstin: { clientId, gstin: v.gstin.trim().toUpperCase() } },
        update: { name: v.name, vendorCode: v.vendorCode, uniqueAttribute: v.uniqueAttribute },
        create: {
          clientId,
          gstin: v.gstin.trim().toUpperCase(),
          name: v.name,
          vendorCode: v.vendorCode,
          uniqueAttribute: v.uniqueAttribute,
        },
      }),
    ),
  );

  return NextResponse.json({ upserted: results.length });
}

export async function GET(req: NextRequest) {
  const clientId = req.nextUrl.searchParams.get('clientId');
  if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });
  const vendors = await prisma.vendor.findMany({ where: { clientId } });
  return NextResponse.json({ vendors });
}
