import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { getRazorpay, PLAN_PRICES_WITH_GST } from '@/lib/razorpay';

/**
 * POST /api/billing/create-order
 * body: { planTier? } — optional; defaults to the client's current planTier. Lets a
 * TRIAL/GRACE_PERIOD/PENDING_PAYMENT client pick Standard or Premium right when they
 * subscribe, not just renew whatever they were on before.
 *
 * Authenticated (CLIENT_ADMIN/CLIENT_STAFF). Used for first-time activation out of
 * TRIAL/GRACE_PERIOD/PENDING_PAYMENT, and for renewing after SUSPENDED (period lapsed).
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !session.clientId) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  const client = await prisma.client.findUnique({ where: { id: session.clientId } });
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });

  let body: { planTier?: string } = {};
  try {
    body = await req.json();
  } catch {
    // no body sent — fine, fall back to the client's current plan
  }
  const planTier = body.planTier === 'PREMIUM' ? 'PREMIUM' : body.planTier === 'STANDARD' ? 'STANDARD' : client.planTier;

  // GST-inclusive — this is the actual amount charged via Razorpay, same figure shown
  // on /billing.
  const amountPaise = PLAN_PRICES_WITH_GST[planTier as 'STANDARD' | 'PREMIUM'] * 100;

  try {
    const razorpay = getRazorpay();
    const order = await razorpay.orders.create({
      amount: amountPaise,
      currency: 'INR',
      receipt: `renew_${client.id}_${Date.now()}`,
      notes: { clientId: client.id, planTier, kind: 'renew' },
    });

    await prisma.payment.create({
      data: {
        clientId: client.id,
        razorpayOrderId: order.id,
        amount: amountPaise,
        planTier,
        status: 'CREATED',
      },
    });

    return NextResponse.json({
      orderId: order.id,
      amount: amountPaise,
      currency: 'INR',
      keyId: process.env.RAZORPAY_KEY_ID,
      companyName: client.name,
      email: client.billingEmail || '',
      phone: client.billingPhone || '',
    });
  } catch (err) {
    console.error('[billing/create-order] razorpay order failed', err);
    return NextResponse.json({ error: 'Could not start payment. Please try again.' }, { status: 500 });
  }
}
