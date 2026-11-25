import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { PLAN_INVOICE_LIMIT, normalizeTier } from '@/lib/razorpay';
import { publicErp } from '@/lib/erp-config';

/**
 * Client list/create — SUPER_ADMIN only. Lists every retailer on the platform, so a
 * CLIENT_STAFF session must never reach this (that would leak other tenants' names).
 */
export async function GET() {
  const session = await getSession();
  if (!session || session.role !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  const clients = await prisma.client.findMany({ orderBy: { createdAt: 'asc' } });
  const safe = clients.map(({ erpConfig, ...rest }) => ({ ...rest, ...publicErp(erpConfig) }));
  return NextResponse.json({ clients: safe }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  const { name, requiresApproval = true, outputMode = 'EXCEL', planTier = 'PACK_200' } = await req.json();
  if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });
  const plan = normalizeTier(planTier);

  // A client created here (by SUPER_ADMIN, from /admin) is Trustline manually onboarding
  // someone outside the self-signup/Razorpay flow — so it starts ACTIVE with a year's
  // headroom, not PENDING_PAYMENT. Billing can still be tightened later via PATCH.
  const client = await prisma.client.create({
    data: {
      name,
      requiresApproval,
      outputMode,
      planTier: plan,
      invoiceLimit: PLAN_INVOICE_LIMIT[plan],
      status: 'ACTIVE',
      currentPeriodEnd: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    },
  });
  return NextResponse.json({ client });
}
