import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyPassword, createSessionCookie, SESSION_COOKIE } from '@/lib/auth';
import { isOverrideActive } from '@/lib/subscription';

export async function POST(req: NextRequest) {
  const { email, password } = await req.json();
  if (!email || !password) {
    return NextResponse.json({ error: 'Email and password are required' }, { status: 400 });
  }

  const user = await prisma.user.findUnique({ where: { email: String(email).toLowerCase().trim() }, include: { client: true } });
  // Same error for "no such user" and "wrong password" — don't reveal which one, standard practice.
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
  }

  const token = await createSessionCookie({
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    clientId: user.clientId,
    clientStatus: user.client?.status,
    trialEndsAt: user.client?.trialEndsAt?.toISOString() ?? null,
    graceEndsAt: user.client?.graceEndsAt?.toISOString() ?? null,
    subscriptionOverride: user.client ? isOverrideActive(user.client) : false,
  });

  const res = NextResponse.json({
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
