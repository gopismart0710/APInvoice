import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/** GET /api/admin/dashboard-stats — SUPER_ADMIN only. Platform-wide overview for the
 * /admin Dashboard tab: client counts by status/plan, and invoices processed this month. */
export async function GET() {
  const session = await getSession();
  if (!session || session.role !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }

  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);

  const [totalClients, byStatus, byPlan, invoicesThisMonth] = await Promise.all([
    prisma.client.count(),
    prisma.client.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.client.groupBy({ by: ['planTier'], _count: { _all: true } }),
    prisma.invoice.count({ where: { createdAt: { gte: startOfMonth } } }),
  ]);

  const statusCounts: Record<string, number> = { TRIAL: 0, GRACE_PERIOD: 0, PENDING_PAYMENT: 0, ACTIVE: 0, SUSPENDED: 0 };
  for (const row of byStatus) statusCounts[row.status] = row._count._all;

  const planCounts: Record<string, number> = { PACK_200: 0, PACK_500: 0, PACK_1000: 0 };
  // Older rows may still say STANDARD / PREMIUM — count them under the pack they map to.
  for (const row of byPlan) {
    const key = row.planTier === 'PREMIUM' ? 'PACK_1000' : row.planTier === 'STANDARD' ? 'PACK_200' : row.planTier;
    planCounts[key] = (planCounts[key] ?? 0) + row._count._all;
  }

  return NextResponse.json(
    { totalClients, statusCounts, planCounts, invoicesThisMonth },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
