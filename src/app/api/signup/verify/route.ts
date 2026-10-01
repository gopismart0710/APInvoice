import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyRazorpaySignature } from '@/lib/razorpay';
import { createSessionCookie, SESSION_COOKIE } from '@/lib/auth';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * POST /api/signup/verify
 * body: { razorpay_order_id, razorpay_payment_id, razorpay_signature }
 *
 * Verifies the Razorpay signature, activates the Client + Payment row, then logs the
 * new CLIENT_ADMIN straight in (same as /api/auth/login) so signup flows straight into
 * the dashboard without a second login step.
 */
export async function POST(req: NextRequest) {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = await req.json();
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return NextResponse.json({ error: 'Missing payment confirmation fields' }, { status: 400 });
  }

  const valid = verifyRazorpaySignature(razorpay_order_id, razorpay_payment_id, razorpay_signature);
  if (!valid) {
    return NextResponse.json({ error: 'Payment signature could not be verified' }, { status: 400 });
  }

  const payment = await prisma.payment.findUnique({ where: { razorpayOrderId: razorpay_order_id } });
  if (!payment) {
    return NextResponse.json({ error: 'Unknown order' }, { status: 404 });
  }

  const periodStart = new Date();
  const periodEnd = new Date(periodStart.getTime() + THIRTY_DAYS_MS);

  await prisma.payment.update({
    where: { id: payment.id },
    data: { razorpayPaymentId: razorpay_payment_id, status: 'PAID', periodStart, periodEnd },
  });

  const client = await prisma.client.update({
    where: { id: payment.clientId },
    data: { status: 'ACTIVE', currentPeriodEnd: periodEnd },
  });

  const user = await prisma.user.findFirst({ where: { clientId: client.id, role: 'CLIENT_ADMIN' } });
  if (!user) {
    // Payment is recorded either way; this would only happen if the Client row was
    // tampered with between signup and verify.
    return NextResponse.json({ ok: true, loggedIn: false });
  }

  const token = await createSessionCookie({
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    clientId: user.clientId,
    clientStatus: client.status,
  });

  const res = NextResponse.json({
    ok: true,
    loggedIn: true,
    user: { name: user.name, email: user.email, role: user.role, clientId: user.clientId },
  });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
