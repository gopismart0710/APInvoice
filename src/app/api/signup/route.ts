import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { hashPassword } from '@/lib/auth';
import { getRazorpay, PLAN_PRICES, PLAN_INVOICE_LIMIT } from '@/lib/razorpay';

/**
 * POST /api/signup
 * body: { companyName, adminName, email, phone, password, planTier }
 *
 * Public (no session). Creates the Client (status PENDING_PAYMENT) + a CLIENT_ADMIN
 * user for them, then opens a Razorpay order for the chosen plan's price. The client
 * only becomes ACTIVE once /api/signup/verify confirms the payment signature.
 */
export async function POST(req: NextRequest) {
  const { companyName, adminName, email, phone, password, planTier } = await req.json();

  if (!companyName || !adminName || !email || !password) {
    return NextResponse.json({ error: 'Company name, your name, email and password are required' }, { status: 400 });
  }
  const plan = planTier === 'PREMIUM' ? 'PREMIUM' : 'STANDARD';
  const normalizedEmail = String(email).toLowerCase().trim();

  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    return NextResponse.json({ error: 'An account with this email already exists. Try logging in instead.' }, { status: 409 });
  }

  const passwordHash = await hashPassword(password);

  const client = await prisma.client.create({
    data: {
      name: companyName,
      status: 'PENDING_PAYMENT',
      planTier: plan,
      invoiceLimit: PLAN_INVOICE_LIMIT[plan],
      billingEmail: normalizedEmail,
      billingPhone: phone || null,
      users: {
        create: {
          email: normalizedEmail,
          passwordHash,
          name: adminName,
          role: 'CLIENT_ADMIN',
        },
      },
    },
  });

  const amountPaise = PLAN_PRICES[plan] * 100;

  try {
    const razorpay = getRazorpay();
    const order = await razorpay.orders.create({
      amount: amountPaise,
      currency: 'INR',
      receipt: `signup_${client.id}`,
      notes: { clientId: client.id, planTier: plan, kind: 'signup' },
    });

    await prisma.payment.create({
      data: {
        clientId: client.id,
        razorpayOrderId: order.id,
        amount: amountPaise,
        planTier: plan,
        status: 'CREATED',
      },
    });

    return NextResponse.json({
      clientId: client.id,
      orderId: order.id,
      amount: amountPaise,
      currency: 'INR',
      keyId: process.env.RAZORPAY_KEY_ID,
      companyName,
      email: normalizedEmail,
      phone: phone || '',
    });
  } catch (err) {
    console.error('[signup] razorpay order failed', err);
    return NextResponse.json({ error: 'Could not start payment. Please try again.' }, { status: 500 });
  }
}
