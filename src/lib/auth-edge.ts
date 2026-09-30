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
  role: 'SUPER_ADMIN' | 'CLIENT_ADMIN' | 'CLIENT_STAFF';
  clientId: string | null;
}

export async function createSessionCookie(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('30d')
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
