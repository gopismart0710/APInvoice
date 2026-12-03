import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { PLAN_PRICES_WITH_GST, PLAN_INVOICE_LIMIT, PACK_TIERS, normalizeTier, TOPUP_SIZE, TOPUP_PRICE_WITH_GST, TOPUP_MAX_UNITS } from '@/lib/razorpay';
import { computeAccessLevel, getUsagePeriodStart, isOverrideActive } from '@/lib/subscription';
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
        planTier: normalizeTier(client.planTier),
        status: client.status,
        invoiceLimit: client.invoiceLimit,
        topUpInvoices: client.topUpInvoices ?? 0,
        currentPeriodEnd: client.currentPeriodEnd,
        currentPeriodStart: client.currentPeriodStart,
        overrideEndsAt: client.overrideEndsAt,
        trialEndsAt: client.trialEndsAt,
        graceEndsAt: client.graceEndsAt,
        subscriptionOverride: isOverrideActive(client),
      },
      access: computeAccessLevel(client),
      price: PLAN_PRICES_WITH_GST[normalizeTier(client.planTier)],
      planPrices: PLAN_PRICES_WITH_GST,
      planLimits: PLAN_INVOICE_LIMIT,
      packTiers: PACK_TIERS,
      topUp: { size: TOPUP_SIZE, priceWithGst: TOPUP_PRICE_WITH_GST, maxUnits: TOPUP_MAX_UNITS },
      invoicesThisPeriod,
      payments,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  await refreshSessionIfStale(res, session, client);
  return res;
}
