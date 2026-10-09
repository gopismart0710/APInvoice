import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { hashPassword, createSessionCookie, SESSION_COOKIE } from '@/lib/auth';
import { PLAN_INVOICE_LIMIT, normalizeTier } from '@/lib/razorpay';
import { isValidGstin } from '@/lib/gst-checks';
import { TRIAL_DAYS, DAY_MS } from '@/lib/subscription';

/**
 * POST /api/signup
 * body: { companyName, adminName, email, phone, password, planTier }
 *
 * Public (no session). Creates the Client + a CLIENT_ADMIN user with a 7-day free
 * TRIAL — no payment required up front. planTier is just the plan they'll be billed for
 * once they choose to subscribe (from /billing); during the trial they get full Standard
 * features regardless. Logs the new admin straight in, same as a normal login.
 */
export async function POST(req: NextRequest) {
  const { companyName, adminName, email, phone, password, planTier, gstin } = await req.json();

  if (!companyName || !adminName || !email || !phone || !password) {
    return NextResponse.json(
      { error: 'Company name, your name, email, phone and password are required' },
      { status: 400 },
    );
  }
  const plan = normalizeTier(planTier);
  const ownGstin = String(gstin ?? '').trim().toUpperCase();
  if (ownGstin && !isValidGstin(ownGstin)) {
    return NextResponse.json({ error: 'That GSTIN is not valid — check it, or leave it blank and add it later.' }, { status: 400 });
  }
  const normalizedEmail = String(email).toLowerCase().trim();

  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    return NextResponse.json({ error: 'An account with this email already exists. Try logging in instead.' }, { status: 409 });
  }

  const passwordHash = await hashPassword(password);
  const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * DAY_MS);

  const client = await prisma.client.create({
    data: {
      name: companyName,
      status: 'TRIAL',
      planTier: plan,
      invoiceLimit: PLAN_INVOICE_LIMIT[plan],
      gstin: ownGstin || null,
      billingEmail: normalizedEmail,
      billingPhone: String(phone).trim(),
      trialEndsAt,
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

  const user = await prisma.user.findFirst({ where: { clientId: client.id, role: 'CLIENT_ADMIN' } });
  if (!user) {
    // Should be unreachable — the user was just created in the same write above.
    return NextResponse.json({ error: 'Account created but could not sign you in. Please log in.' }, { status: 500 });
  }

  const token = await createSessionCookie({
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    clientId: user.clientId,
    clientStatus: 'TRIAL',
    trialEndsAt: trialEndsAt.toISOString(),
    graceEndsAt: null,
  });

  const res = NextResponse.json({
    ok: true,
    trialEndsAt: trialEndsAt.toISOString(),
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
