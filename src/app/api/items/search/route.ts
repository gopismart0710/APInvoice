import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/**
 * GET /api/items/search?invoiceId=...&q=...
 * Searches the item master of the invoice's client by internal code, internal description or
 * vendor code. Returns up to 25 distinct internal items. scope = all | code | desc. Used to map a line that is not in the
 * item master (the choice is saved via the line confirm endpoint).
 */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const invoiceId = req.nextUrl.searchParams.get('invoiceId') ?? '';
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim();
  const scopeParam = req.nextUrl.searchParams.get('scope') ?? 'all';
  const scope = scopeParam === 'code' || scopeParam === 'desc' ? scopeParam : 'all';
  if (!invoiceId) return NextResponse.json({ error: 'invoiceId is required' }, { status: 400 });
  if (q.length < 2) return NextResponse.json({ items: [] });

  const invoice = await prisma.invoice.findUnique({ where: { id: invoiceId }, select: { clientId: true } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (session.role !== 'SUPER_ADMIN' && invoice.clientId !== session.clientId) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }

  const rows = await prisma.itemMaster.findMany({
    where: {
      clientId: invoice.clientId,
      OR: scope === 'code'
        ? [{ internalCode: { contains: q, mode: 'insensitive' } }, { matchAttribute: { contains: q, mode: 'insensitive' } }]
        : scope === 'desc'
          ? [{ internalDesc: { contains: q, mode: 'insensitive' } }]
          : [
              { internalCode: { contains: q, mode: 'insensitive' } },
              { internalDesc: { contains: q, mode: 'insensitive' } },
              { matchAttribute: { contains: q, mode: 'insensitive' } },
            ],
    },
    orderBy: { internalCode: 'asc' },
    take: 200,
  });

  // One entry per internal item (the master can hold several vendor codes for the same item).
  const seen = new Set<string>();
  const items: { internalCode: string; internalDesc: string }[] = [];
  for (const r of rows) {
    if (seen.has(r.internalCode)) continue;
    seen.add(r.internalCode);
    items.push({ internalCode: r.internalCode, internalDesc: r.internalDesc });
    if (items.length >= 25) break;
  }
  return NextResponse.json({ items });
}
