import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

/** GET /api/invoices?clientId=... — list invoices for the dashboard table. */
export async function GET(req: NextRequest) {
  const clientId = req.nextUrl.searchParams.get('clientId');
  if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });

  const invoices = await prisma.invoice.findMany({
    where: { clientId },
    include: { vendor: true, lineItems: true },
    orderBy: { createdAt: 'desc' },
  });

  return NextResponse.json({ invoices });
}
