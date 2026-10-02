// GET /sso/trustline?token=...  — one-click sign-in from Trustline Admin Hub.
//
// If the hub's pass is valid, this logs the person in as a TInvoice SUPER_ADMIN
// exactly the way /api/auth/login does (same session cookie, same flags) and
// opens /admin. It never creates accounts.
//
// Which TInvoice account is used:
//   1. a SUPER_ADMIN user whose email equals the hub email, otherwise
//   2. the SUPER_ADMIN user with email TRUSTLINE_SSO_ADMIN_EMAIL (Railway variable), otherwise
//   3. the only SUPER_ADMIN, if TInvoice has exactly one.
// Optional: TRUSTLINE_SSO_ADMINS = comma-separated hub emails allowed to sign in.
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { createSessionCookie, SESSION_COOKIE } from '@/lib/auth';
import { verifyHubPass } from '@/lib/trustline-sso';

export const dynamic = 'force-dynamic';

function deny(reason: string, status = 401) {
  console.warn(`[trustline-sso] rejected (${reason})`);
  return new NextResponse(
    '<p style="font-family:sans-serif">This sign-in link is invalid or has expired. ' +
      'Please open TInvoice again from Trustline Admin.</p>',
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  );
}

export async function GET(req: NextRequest) {
  const result = await verifyHubPass(req.nextUrl.searchParams.get('token'));
  if (!result.admin) return deny(result.error || 'invalid');
  const hubEmail = result.admin.email;

  const allowList = (process.env.TRUSTLINE_SSO_ADMINS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (allowList.length && !allowList.includes(hubEmail)) return deny('email not in TRUSTLINE_SSO_ADMINS', 403);

  const fallbackEmail = (process.env.TRUSTLINE_SSO_ADMIN_EMAIL || '').trim().toLowerCase();
  let user =
    (await prisma.user.findFirst({ where: { email: hubEmail, role: 'SUPER_ADMIN' } })) ??
    (fallbackEmail ? await prisma.user.findFirst({ where: { email: fallbackEmail, role: 'SUPER_ADMIN' } }) : null);
  if (!user) {
    // No email match: if TInvoice has exactly one SUPER_ADMIN, that is the Trustline admin account.
    const admins = await prisma.user.findMany({ where: { role: 'SUPER_ADMIN' }, take: 2 });
    if (admins.length === 1) user = admins[0];
  }

  if (!user) {
    console.warn(`[trustline-sso] no SUPER_ADMIN for ${hubEmail} (set TRUSTLINE_SSO_ADMIN_EMAIL)`);
    return new NextResponse(
      '<p style="font-family:sans-serif">No matching TInvoice super admin account was found. ' +
        'In Railway, set TRUSTLINE_SSO_ADMIN_EMAIL to the email you use to log in to TInvoice admin.</p>',
      { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
    );
  }

  // Same session payload as /api/auth/login — SUPER_ADMIN has no client.
  const token = await createSessionCookie({
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    clientId: user.clientId,
  });
  console.log(`[trustline-sso] platform admin sign-in: ${hubEmail} as ${user.email}`);

  const res = NextResponse.redirect(new URL('/admin', req.url));
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  res.headers.set('Cache-Control', 'no-store');
  res.headers.set('Referrer-Policy', 'no-referrer');
  return res;
}
