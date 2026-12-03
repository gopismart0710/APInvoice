import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { isOverrideActive } from '@/lib/subscription';
import {
  getRazorpay,
  PLAN_PRICES_WITH_GST,
  annualPriceWithGst,
  TOPUP_SIZE,
  TOPUP_PRICE_WITH_GST,
  TOPUP_MAX_UNITS,
  normalizeTier,
  PACK_TIERS,
} from '@/lib/razorpay';

/**
 * POST /api/billing/create-order
 * body: { planTier?, billing?: 'MONTHLY' | 'ANNUAL', kind?, units? }
 * planTier defaults to the client's current planTier. billing defaults to MONTHLY.
 * ANNUAL = 10 months' price for a 365-day period (see ANNUAL_PAID_MONTHS in razorpay.ts).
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

  let body: { planTier?: string; kind?: string; units?: number; billing?: string } = {};
  try {
    body = await req.json();
  } catch {
    // no body sent — fine, fall back to the client's current plan
  }

  // Top-up: extra invoices for the CURRENT period. Only for an active, paying client.
  const isTopUp = body.kind === 'TOPUP';
  if (isTopUp && (client.status !== 'ACTIVE' || isOverrideActive(client))) {
    return NextResponse.json({ error: 'Top-ups are available once your subscription is active.' }, { status: 409 });
  }
  const units = Math.min(Math.max(Math.floor(Number(body.units) || 1), 1), TOPUP_MAX_UNITS);

  const planTier = normalizeTier(body.planTier ?? client.planTier);
  if (!isTopUp && !PACK_TIERS.includes(planTier)) {
    return NextResponse.json({ error: 'That plan is not available. Please choose the 2,000-invoice pack.' }, { status: 400 });
  }
  const annual = !isTopUp && body.billing === 'ANNUAL';

  // GST-inclusive — this is the actual amount charged via Razorpay, same figure shown
  // on /billing.
  const rupees = isTopUp
    ? TOPUP_PRICE_WITH_GST * units
    : annual
      ? annualPriceWithGst(planTier)
      : PLAN_PRICES_WITH_GST[planTier];
  const amountPaise = rupees * 100;

  try {
    const razorpay = getRazorpay();
    const order = await razorpay.orders.create({
      amount: amountPaise,
      currency: 'INR',
      // Razorpay allows at most 40 characters here. 'ap_' marks APInvoice orders in the
      // Razorpay dashboard, which is shared with Kanaku, TInvoice and TRecon.
      receipt: `ap_${client.id.slice(-12)}_${Date.now()}`,
      // Capture automatically, whatever the Razorpay account's capture setting is.
      payment_capture: true,
      // billing is read back by /api/billing/verify to set the period length.
      notes: { app: 'APInvoice', clientId: client.id, planTier, kind: isTopUp ? 'topup' : 'renew', billing: annual ? 'annual' : 'monthly' },
    });

    await prisma.payment.create({
      data: {
        clientId: client.id,
        razorpayOrderId: order.id,
        amount: amountPaise,
        planTier: isTopUp ? normalizeTier(client.planTier) : planTier,
        kind: isTopUp ? 'TOPUP' : 'PLAN',
        topUpInvoices: isTopUp ? units * TOPUP_SIZE : 0,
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
