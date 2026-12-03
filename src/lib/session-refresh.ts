import type { NextResponse } from 'next/server';
import { createSessionCookie, SESSION_COOKIE, type SessionPayload } from '@/lib/auth';
import { isOverrideActive } from '@/lib/subscription';

interface LiveClient {
  status: string;
  trialEndsAt: Date | null;
  graceEndsAt: Date | null;
  subscriptionOverride?: boolean | null;
  overrideEndsAt?: Date | null;
}

/**
 * The login cookie carries a snapshot of the client's subscription state that middleware
 * uses for its fast redirect. If the live database row has moved on (admin activated the
 * client, flipped the override, a payment landed...) re-issue the cookie on this response
 * so the very next page load uses the live values — no log out / log in needed.
 * Returns true when it re-issued the cookie.
 */
export async function refreshSessionIfStale(res: NextResponse, session: SessionPayload, client: LiveClient): Promise<boolean> {
  const fresh = {
    clientStatus: client.status as SessionPayload['clientStatus'],
    trialEndsAt: client.trialEndsAt?.toISOString() ?? null,
    graceEndsAt: client.graceEndsAt?.toISOString() ?? null,
    subscriptionOverride: isOverrideActive(client),
  };
  const same =
    session.clientStatus === fresh.clientStatus &&
    (session.trialEndsAt ?? null) === fresh.trialEndsAt &&
    (session.graceEndsAt ?? null) === fresh.graceEndsAt &&
    (session.subscriptionOverride ?? false) === fresh.subscriptionOverride;
  if (same) return false;

  const token = await createSessionCookie({ ...session, ...fresh });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  return true;
}
