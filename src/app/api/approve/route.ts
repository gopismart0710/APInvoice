import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

/**
 * POST /api/approve
 * body: { invoiceId, approve: boolean, approvedBy: string, corrections?: Partial<LineItem>[] }
 *
 * Q7/Q8: retailer's own staff review the extracted data against the scanned copy before
 * it's finalized. `corrections` lets them fix a field the AI got wrong before approving —
 * kept minimal here (line-item field overwrite by id) since the review UI isn't built yet.
 */
export async function POST(req: NextRequest) {
  const { invoiceId, approve, approvedBy, corrections } = await req.json();

  if (!invoiceId || typeof approve !== 'boolean' || !approvedBy) {
    return NextResponse.json({ error: 'invoiceId, approve, and approvedBy are required' }, { status: 400 });
  }

  if (Array.isArray(corrections)) {
    for (const c of corrections) {
      if (!c.id) continue;
      const { id, ...fields } = c;
      await prisma.lineItem.update({ where: { id }, data: fields });
    }
  }

  const invoice = await prisma.invoice.update({
    where: { id: invoiceId },
    data: {
      status: approve ? 'APPROVED' : 'REJECTED',
      approvedBy,
      approvedAt: new Date(),
    },
    include: { lineItems: true },
  });

  return NextResponse.json({ invoice });
}
