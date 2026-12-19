import { NextRequest, NextResponse } from 'next/server';
import { verifySessionToken, SESSION_COOKIE } from '@/lib/auth-edge';
import { computeAccessLevel } from '@/lib/subscription';

// Everything requires a logged-in session except the login page itself, the auth API,
// and Next.js internals/static assets. /admin additionally requires SUPER_ADMIN — see
// the extra check below.
const PUBLIC_PATHS = [
  '/login',
  '/signup',
  '/forgot-password',
  '/reset-password',
  '/api/auth/login',
  '/api/signup',
  '/api/signup/verify',
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
  '/sso/trustline',
  // Opened by a phone scanning the desktop QR code. The one-time token in the link is the login.
  '/api/capture/pair',
];
// Reachable even by a non-ACTIVE client, so they can pay/renew and log out.
const BILLING_EXEMPT_PATHS = ['/billing', '/api/billing', '/api/billing/create-order', '/api/billing/verify', '/api/auth/logout', '/api/auth/me'];

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Static files under /public (logo, manifest, PWA icons, etc.) must always be
  // servable, logged in or not — otherwise an unauthenticated page (like /login
  // itself) requesting one gets swept into the auth check below and redirected to
  // /login instead of getting the image, which is exactly what broke the "Powered by
  // Trustline" logo on the login page.
  const isStaticAsset = /\.(png|jpe?g|gif|svg|ico|webp|avif|css|js|woff2?|ttf|json|txt|map|webmanifest)$/i.test(pathname);

  if (
    isStaticAsset ||
    PUBLIC_PATHS.some((p) => pathname === p) ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/favicon')
  ) {
    return NextResponse.next();
  }

  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = token ? await verifySessionToken(token) : null;

  if (!session) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }
    const loginUrl = new URL('/login', req.url);
    return NextResponse.redirect(loginUrl);
  }

  // SUPER_ADMIN (Trustline) has no client of its own, so the root page — one tenant's
  // invoice screen — was never a sensible landing spot and doesn't scale past one
  // client. Its home is always the admin portal.
  if (pathname === '/' && session.role === 'SUPER_ADMIN') {
    return NextResponse.redirect(new URL('/admin', req.url));
  }

  if (pathname.startsWith('/admin') && session.role !== 'SUPER_ADMIN' && session.role !== 'CLIENT_ADMIN') {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
    }
    return NextResponse.redirect(new URL('/', req.url));
  }

  // Non-SUPER_ADMIN sessions get locked to the billing page only once access is fully
  // LOCKED (trial AND its 15-day grace window both lapsed, or PENDING_PAYMENT/SUSPENDED).
  // ACTIVE and TRIAL are FULL access; a lapsed-trial GRACE client still gets normal page
  // access here — the upload endpoint itself is what blocks new invoices during GRACE.
  if (session.role !== 'SUPER_ADMIN' && session.clientStatus) {
    const access = computeAccessLevel({
      status: session.clientStatus,
      trialEndsAt: session.trialEndsAt ?? null,
      graceEndsAt: session.graceEndsAt ?? null,
      subscriptionOverride: session.subscriptionOverride ?? false,
    });
    if (access === 'LOCKED') {
      const exempt = BILLING_EXEMPT_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'));
      if (!exempt) {
        if (pathname.startsWith('/api/')) {
          return NextResponse.json({ error: 'Subscription inactive. Visit /billing to activate.' }, { status: 402 });
        }
        // ?locked=1 tells /billing this was an automatic bounce: if the live database says
        // the client is actually fine (cookie snapshot was stale), /billing refreshes the
        // cookie and sends them straight back, instead of leaving them stuck.
        return NextResponse.redirect(new URL('/billing?locked=1', req.url));
      }
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
