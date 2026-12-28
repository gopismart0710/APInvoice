import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/**
 * GET /api/invoices?clientId=...&status=...&date=YYYY-MM-DD — list invoices for the
 * dashboard table, with optional status/day filters. Also returns a `summary` count
 * per status for that day (ignoring the status filter itself), so the dashboard can
 * show an "Imported X · Pending Y · Approved Z · Exported W" strip for the day.
 */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const requestedClientId = req.nextUrl.searchParams.get('clientId');
  // CLIENT_STAFF/CLIENT_ADMIN can only ever see their own client's invoices, no matter
  // what's in the URL.
  const clientId = session.role !== 'SUPER_ADMIN' ? session.clientId : requestedClientId;
  if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });
  if (session.role !== 'SUPER_ADMIN' && requestedClientId && requestedClientId !== session.clientId) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }

  const status = req.nextUrl.searchParams.get('status');
  const date = req.nextUrl.searchParams.get('date'); // YYYY-MM-DD, local-day filter

  let dateRange: { gte: Date; lt: Date } | undefined;
  if (date) {
    const start = new Date(`${date}T00:00:00`);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    dateRange = { gte: start, lt: end };
  }

  // A SCANNER login only sees the invoices it captured, and only their status — no
  // amounts, lines, scans or actions.
  if (session.role === 'SCANNER') {
    const mine = await prisma.invoice.findMany({
      where: { clientId, capturedById: session.userId },
      select: { id: true, invoiceNumber: true, status: true, createdAt: true, extractedAt: true, pageCount: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return NextResponse.json({ invoices: mine, summary: {} }, { headers: { 'Cache-Control': 'no-store' } });
  }

  // A CLIENT_STAFF login sees only the invoices it captured. A CLIENT_ADMIN sees all of them.
  const ownOnly = session.role === 'CLIENT_STAFF' ? { capturedById: session.userId } : {};
  const found = await prisma.invoice.findMany({
    where: {
      clientId,
      ...ownOnly,
      ...(status && status !== 'ALL' ? { status: status as never } : {}),
      ...(dateRange ? { createdAt: dateRange } : {}),
    },
    include: { vendor: true, lineItems: true },
    orderBy: { createdAt: 'desc' },
  });

  // The ERP item description for each matched internal code, shown under the printed description.
  const codes = [...new Set(found.flatMap((inv) => inv.lineItems.map((li) => li.matchedInternalCode).filter((c): c is string => !!c)))];
  const masters = codes.length
    ? await prisma.itemMaster.findMany({ where: { clientId, internalCode: { in: codes } }, select: { internalCode: true, internalDesc: true } })
    : [];
  const erpDesc = new Map(masters.map((m) => [m.internalCode, m.internalDesc]));
  const invoices = found.map((inv) => ({
    ...inv,
    lineItems: inv.lineItems.map((li) => ({
      ...li,
      erpDesc: li.matchedInternalCode ? erpDesc.get(li.matchedInternalCode) ?? null : null,
    })),
  }));

  const grouped = await prisma.invoice.groupBy({
    by: ['status'],
    where: { clientId, ...ownOnly, ...(dateRange ? { createdAt: dateRange } : {}) },
    _count: { _all: true },
  });
  const summary: Record<string, number> = {};
  for (const g of grouped) summary[g.status] = g._count._all;

  return NextResponse.json({ invoices, summary }, { headers: { 'Cache-Control': 'no-store' } });
}
