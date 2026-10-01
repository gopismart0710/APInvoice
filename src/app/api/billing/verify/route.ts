import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession, createSessionCookie, SESSION_COOKIE } from '@/lib/auth';
import { verifyRazorpaySignature, PLAN_INVOICE_LIMIT } from '@/lib/razorpay';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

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

  const periodStart = new Date();
  const periodEnd = new Date(periodStart.getTime() + THIRTY_DAYS_MS);

  await prisma.payment.update({
    where: { id: payment.id },
    data: { razorpayPaymentId: razorpay_payment_id, status: 'PAID', periodStart, periodEnd },
  });

  // The plan paid for here (possibly chosen fresh at this checkout, via create-order's
  // planTier body param) is what actually takes effect — not whatever the client row
  // was defaulted to at signup/trial.
  await prisma.client.update({
    where: { id: session.clientId },
    data: {
      status: 'ACTIVE',
      currentPeriodEnd: periodEnd,
      planTier: payment.planTier,
      invoiceLimit: PLAN_INVOICE_LIMIT[payment.planTier as 'STANDARD' | 'PREMIUM'],
      trialEndsAt: null,
      graceEndsAt: null,
    },
  });

  // Re-issue the session cookie so the JWT's clientStatus snapshot (which middleware
  // reads to redirect) reflects the just-paid ACTIVE status immediately, instead of
  // bouncing them back to /billing until they next log in.
  const token = await createSessionCookie({ ...session, clientStatus: 'ACTIVE', trialEndsAt: null, graceEndsAt: null });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
