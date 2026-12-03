import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { nextPeriodStart } from '@/lib/subscription';
import { getSession } from '@/lib/auth';
import { PLAN_INVOICE_LIMIT, TOPUP_SIZE, normalizeTier } from '@/lib/razorpay';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * POST /api/admin/clients/:id/manual-payment — SUPER_ADMIN only.
 * body: { planTier, amountRupees, periodDays?, referenceNote? }
 *
 * Covers a client who paid directly via RTGS/NEFT/IMPS to Trustline's bank account
 * instead of through Razorpay. Records a Payment row (method: BANK_TRANSFER, no
 * razorpayOrderId) so it still shows in their payment history, and activates the
 * client exactly as a Razorpay verification would — same status/plan/limit/period
 * fields, clearing any trial/grace timestamps.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session || session.role !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }

  const { planTier, amountRupees, periodDays, referenceNote, kind, units } = await req.json();
  const plan = normalizeTier(planTier);
  const amount = Number(amountRupees);
  if (!amount || amount <= 0) {
    return NextResponse.json({ error: 'A positive payment amount (in rupees) is required' }, { status: 400 });
  }
  const days = Number(periodDays) > 0 ? Number(periodDays) : 30;

  const client = await prisma.client.findUnique({ where: { id: params.id } });
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });

  // Top-up paid by bank transfer: add invoices to the current period, leave the plan alone.
  if (kind === 'TOPUP') {
    if (client.status !== 'ACTIVE') {
      return NextResponse.json({ error: 'Top-ups can only be added to an Active client.' }, { status: 409 });
    }
    const n = Math.min(Math.max(Math.floor(Number(units) || 1), 1), 50);
    const topPayment = await prisma.payment.create({
      data: {
        clientId: client.id,
        amount: Math.round(amount * 100),
        planTier: normalizeTier(client.planTier),
        kind: 'TOPUP',
        topUpInvoices: n * TOPUP_SIZE,
        status: 'PAID',
        method: 'BANK_TRANSFER',
        referenceNote: referenceNote ? String(referenceNote).trim() : null,
        recordedBy: session.userId,
      },
    });
    const upd = await prisma.client.update({ where: { id: client.id }, data: { topUpInvoices: { increment: n * TOPUP_SIZE } } });
    return NextResponse.json({ client: upd, payment: topPayment });
  }

  const periodStart = nextPeriodStart(client);
  const periodEnd = new Date(periodStart.getTime() + days * DAY_MS);

  const payment = await prisma.payment.create({
    data: {
      clientId: client.id,
      amount: Math.round(amount * 100),
      planTier: plan,
      status: 'PAID',
      method: 'BANK_TRANSFER',
      referenceNote: referenceNote ? String(referenceNote).trim() : null,
      recordedBy: session.userId,
      periodStart,
      periodEnd,
    },
  });

  const updated = await prisma.client.update({
    where: { id: client.id },
    data: {
      status: 'ACTIVE',
      planTier: plan,
      invoiceLimit: PLAN_INVOICE_LIMIT[plan],
      topUpInvoices: 0,
      currentPeriodEnd: periodEnd,
      currentPeriodStart: periodStart,
      // A paid period replaces any complimentary access.
      subscriptionOverride: false,
      overrideEndsAt: null,
      trialEndsAt: null,
      graceEndsAt: null,
    },
  });

  return NextResponse.json({ client: updated, payment });
}
