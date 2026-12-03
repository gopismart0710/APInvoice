import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { nextPeriodStart } from '@/lib/subscription';
import { getSession, createSessionCookie, SESSION_COOKIE } from '@/lib/auth';
import {
  getRazorpay,
  verifyRazorpaySignature,
  PLAN_INVOICE_LIMIT,
  ANNUAL_PERIOD_DAYS,
  ANNUAL_INVOICE_MULTIPLIER,
  normalizeTier,
} from '@/lib/razorpay';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** POST /api/billing/verify — same signature check as signup/verify, but for a renewal. */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !session.clientId) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = await req.json();
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return NextResponse.json({ error: 'Missing payment confirmation fields' }, { status: 400 });
  }

  const valid = verifyRazorpaySignature(razorpay_order_id, razorpay_payment_id, razorpay_signature);
  if (!valid) {
    return NextResponse.json({ error: 'Payment signature could not be verified' }, { status: 400 });
  }

  const payment = await prisma.payment.findUnique({ where: { razorpayOrderId: razorpay_order_id } });
  if (!payment || payment.clientId !== session.clientId) {
    return NextResponse.json({ error: 'Unknown order' }, { status: 404 });
  }

  // Top-up: add the purchased invoices to the current period; plan, status and period
  // dates are untouched. (Idempotent: a repeat call for an already-PAID order does nothing.)
  if (payment.kind === 'TOPUP') {
    if (payment.status !== 'PAID') {
      await prisma.payment.update({
        where: { id: payment.id },
        data: { razorpayPaymentId: razorpay_payment_id, status: 'PAID' },
      });
      await prisma.client.update({
        where: { id: session.clientId },
        data: { topUpInvoices: { increment: payment.topUpInvoices } },
      });
    }
    return NextResponse.json({ ok: true, topUp: payment.topUpInvoices });
  }

  // Already applied (e.g. the page called verify twice) — don't extend the period again.
  if (payment.status === 'PAID') {
    return NextResponse.json({ ok: true, alreadyApplied: true });
  }

  // Read back whether this order was an annual purchase (set in create-order's notes).
  let annual = false;
  try {
    const order: any = await getRazorpay().orders.fetch(razorpay_order_id);
    annual = order?.notes?.billing === 'annual';
  } catch (err) {
    console.error('[billing/verify] could not read order', err);
    return NextResponse.json(
      { error: 'Payment received but we could not confirm your plan. Please refresh, or contact support.' },
      { status: 502 },
    );
  }

  const current = await prisma.client.findUnique({ where: { id: session.clientId } });
  const periodStart = current ? nextPeriodStart(current) : new Date();
  const periodEnd = annual
    ? new Date(periodStart.getTime() + ANNUAL_PERIOD_DAYS * DAY_MS)
    : new Date(periodStart.getTime() + THIRTY_DAYS_MS);

  await prisma.payment.update({
    where: { id: payment.id },
    data: { razorpayPaymentId: razorpay_payment_id, status: 'PAID', periodStart, periodEnd },
  });

  // The pack paid for here (possibly chosen fresh at this checkout, via create-order's
  // planTier body param) is what takes effect. A new period also resets any top-up.
  const tier = normalizeTier(payment.planTier);
  const invoiceLimit = PLAN_INVOICE_LIMIT[tier] * (annual ? ANNUAL_INVOICE_MULTIPLIER : 1);
  await prisma.client.update({
    where: { id: session.clientId },
    data: {
      status: 'ACTIVE',
      currentPeriodEnd: periodEnd,
      currentPeriodStart: periodStart,
      // A paid period replaces any complimentary access.
      subscriptionOverride: false,
      overrideEndsAt: null,
      planTier: tier,
      invoiceLimit,
      topUpInvoices: 0,
      trialEndsAt: null,
      graceEndsAt: null,
    },
  });

  // Re-issue the session cookie so the JWT's clientStatus snapshot (which middleware
  // reads to redirect) reflects the just-paid ACTIVE status immediately, instead of
  // bouncing them back to /billing until they next log in.
  const token = await createSessionCookie({ ...session, clientStatus: 'ACTIVE', trialEndsAt: null, graceEndsAt: null });
  const res = NextResponse.json({ ok: true, annual });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
