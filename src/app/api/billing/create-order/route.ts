import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { getRazorpay, PLAN_PRICES } from '@/lib/razorpay';

/**
 * POST /api/billing/create-order
 * Authenticated (CLIENT_ADMIN/CLIENT_STAFF). Opens a renewal order for the caller's
 * own client, at their current plan's price. Used both for a first-time PENDING_PAYMENT
 * client finishing checkout, and for renewing after SUSPENDED (period lapsed).
 */
export async function POST() {
  const session = await getSession();
  if (!session || !session.clientId) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  const client = await prisma.client.findUnique({ where: { id: session.clientId } });
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });

  const amountPaise = PLAN_PRICES[client.planTier as 'STANDARD' | 'PREMIUM'] * 100;

  try {
    const razorpay = getRazorpay();
    const order = await razorpay.orders.create({
      amount: amountPaise,
      currency: 'INR',
      receipt: `renew_${client.id}_${Date.now()}`,
      notes: { clientId: client.id, planTier: client.planTier, kind: 'renew' },
    });

    await prisma.payment.create({
      data: {
        clientId: client.id,
        razorpayOrderId: order.id,
        amount: amountPaise,
        planTier: client.planTier,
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
