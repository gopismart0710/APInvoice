import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/** GET /api/invoices?clientId=... — list invoices for the dashboard table. */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const requestedClientId = req.nextUrl.searchParams.get('clientId');
  // CLIENT_STAFF can only ever see their own client's invoices, no matter what's in the URL.
  const clientId = session.role === 'CLIENT_STAFF' ? session.clientId : requestedClientId;
  if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });
  if (session.role === 'CLIENT_STAFF' && requestedClientId && requestedClientId !== session.clientId) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }

  const invoices = await prisma.invoice.findMany({
    where: { clientId },
    include: { vendor: true, lineItems: true },
    orderBy: { createdAt: 'desc' },
  });

  return NextResponse.json({ invoices }, { headers: { 'Cache-Control': 'no-store' } });
}
