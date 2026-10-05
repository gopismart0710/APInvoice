import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { PLAN_PRICES_WITH_GST } from '@/lib/razorpay';
import { computeAccessLevel, getUsagePeriodStart } from '@/lib/subscription';
import { syncClientLifecycle } from '@/lib/subscription-server';
import { refreshSessionIfStale } from '@/lib/session-refresh';

/** GET /api/billing — the caller's own client's plan/status/usage, for the /billing page. */
export async function GET() {
  const session = await getSession();
  if (!session || !session.clientId) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  let client = await prisma.client.findUnique({ where: { id: session.clientId } });
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
  client = await syncClientLifecycle(client);

  const periodStart = getUsagePeriodStart(client);
  const invoicesThisPeriod = periodStart
    ? await prisma.invoice.count({ where: { clientId: client.id, createdAt: { gte: periodStart } } })
    : 0;

  const payments = await prisma.payment.findMany({
    where: { clientId: client.id, status: 'PAID' },
    orderBy: { createdAt: 'desc' },
    take: 12,
  });

  const res = NextResponse.json(
    {
      client: {
        name: client.name,
        planTier: client.planTier,
        status: client.status,
        invoiceLimit: client.invoiceLimit,
        currentPeriodEnd: client.currentPeriodEnd,
        trialEndsAt: client.trialEndsAt,
        graceEndsAt: client.graceEndsAt,
        subscriptionOverride: client.subscriptionOverride,
      },
      access: computeAccessLevel(client),
      price: PLAN_PRICES_WITH_GST[client.planTier as 'STANDARD' | 'PREMIUM'],
      planPrices: PLAN_PRICES_WITH_GST,
      invoicesThisPeriod,
      payments,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  await refreshSessionIfStale(res, session, client);
  return res;
}
