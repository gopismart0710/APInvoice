import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { canActOn } from '@/lib/invoice-access';
import { autoPushGrpo } from '@/lib/auto-grpo';

/**
 * POST /api/approve
 * body: { invoiceId, approve: boolean, approvedBy: string, corrections?: Partial<LineItem>[] }
 *
 * Q7/Q8: retailer's own staff review the extracted data against the scanned copy before
 * it's finalized. `corrections` lets them fix a field the AI got wrong before approving —
 * kept minimal here (line-item field overwrite by id) since the review UI isn't built yet.
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });
  const { invoiceId, approve, approvedBy, corrections } = await req.json();

  if (!invoiceId || typeof approve !== 'boolean' || !approvedBy) {
    return NextResponse.json({ error: 'invoiceId, approve, and approvedBy are required' }, { status: 400 });
  }

  const target = await prisma.invoice.findUnique({ where: { id: invoiceId } });
  if (!target) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (!canActOn(session, target)) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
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
    include: { lineItems: true, vendor: true },
  });

  // Approved and clean: push the draft GRPO automatically if the client has that switch on (never blocks the reply).
  if (approve) void autoPushGrpo(invoice.id);

  return NextResponse.json({ invoice });
}
