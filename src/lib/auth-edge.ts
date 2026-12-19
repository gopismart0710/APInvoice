// Edge-safe subset of auth.ts (no bcryptjs, no next/headers) — this is the only auth
// module middleware.ts may import, since middleware runs on the Edge runtime and both
// bcryptjs and next/headers' cookies() break there.
import { SignJWT, jwtVerify } from 'jose';

export const SESSION_COOKIE = 'tinvoice_session';

const secretString = process.env.AUTH_SECRET || 'INSECURE-DEV-ONLY-SET-AUTH-SECRET-ENV-VAR';
const secret = new TextEncoder().encode(secretString);

export interface SessionPayload {
  userId: string;
  email: string;
  name: string;
  role: 'SUPER_ADMIN' | 'CLIENT_ADMIN' | 'CLIENT_STAFF' | 'SCANNER';
  clientId: string | null;
  // Snapshot of Client subscription fields at login time, used by middleware for a fast
  // redirect to /billing without an Edge-runtime DB call (via computeAccessLevel in
  // subscription.ts). Route handlers that gate on subscription state (e.g. /api/extract)
  // re-check the live value in Postgres — this is UX only.
  clientStatus?: 'TRIAL' | 'GRACE_PERIOD' | 'PENDING_PAYMENT' | 'ACTIVE' | 'SUSPENDED';
  trialEndsAt?: string | null;
  graceEndsAt?: string | null;
  subscriptionOverride?: boolean;
}

export async function createSessionCookie(payload: SessionPayload, ttl = '30d'): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(ttl)
    .sign(secret);
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, secret);
    return payload as unknown as SessionPayload;
  } catch {
    return null;
  }
}
