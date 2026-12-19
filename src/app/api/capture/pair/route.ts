import { NextRequest, NextResponse } from 'next/server';
import { getSession, createSessionCookie, SESSION_COOKIE } from '@/lib/auth';
import { createPairToken, redeemPairToken } from '@/lib/capture-pair';

/** POST: a logged-in desktop user asks for a one-time QR link that signs a phone in for capture only. */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins cannot make a QR code' }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const clientId = session.role !== 'SUPER_ADMIN' ? session.clientId : String(body.clientId ?? '');
  if (!clientId) return NextResponse.json({ error: 'Choose a client first' }, { status: 400 });

  // The phone gets a capture-only session: role SCANNER, 8 hours, for this client.
  const token = createPairToken({ ...session, role: 'SCANNER', clientId });
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host;
  const proto = req.headers.get('x-forwarded-proto') ?? 'https';
  return NextResponse.json({
    url: `${proto}://${host}/api/capture/pair?token=${encodeURIComponent(token)}`,
    expiresInSeconds: 300,
  });
}

/** GET: the phone opens the link from the QR code. The one-time token signs it in and opens /capture. */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token') ?? '';
  const phoneSession = token ? redeemPairToken(token) : null;
  if (!phoneSession) {
    return new NextResponse(
      '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><p style="font-family:sans-serif;padding:24px">This QR code has expired or was already used. Open the invoice page on the computer and make a new one.</p>',
      { status: 410, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    );
  }
  const cookie = await createSessionCookie(phoneSession, '8h');
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host;
  const proto = req.headers.get('x-forwarded-proto') ?? 'https';
  const res = NextResponse.redirect(`${proto}://${host}/capture`);
  res.cookies.set(SESSION_COOKIE, cookie, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 8,
  });
  return res;
}
