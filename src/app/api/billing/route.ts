import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { PLAN_PRICES } from '@/lib/razorpay';

/** GET /api/billing — the caller's own client's plan/status/usage, for the /billing page. */
export async function GET() {
  const session = await getSession();
  if (!session || !session.clientId) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  const client = await prisma.client.findUnique({ where: { id: session.clientId } });
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });

  const periodStart = client.currentPeriodEnd
    ? new Date(client.currentPeriodEnd.getTime() - 30 * 24 * 60 * 60 * 1000)
    : null;

  const invoicesThisPeriod = periodStart
    ? await prisma.invoice.count({ where: { clientId: client.id, createdAt: { gte: periodStart } } })
    : 0;

  const payments = await prisma.payment.findMany({
    where: { clientId: client.id, status: 'PAID' },
    orderBy: { createdAt: 'desc' },
    take: 12,
  });

  return NextResponse.json(
    {
      client: {
        name: client.name,
        planTier: client.planTier,
        status: client.status,
        invoiceLimit: client.invoiceLimit,
        currentPeriodEnd: client.currentPeriodEnd,
      },
      price: PLAN_PRICES[client.planTier as 'STANDARD' | 'PREMIUM'],
      invoicesThisPeriod,
      payments,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
