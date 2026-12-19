import { randomBytes, createHash } from 'crypto';
import type { SessionPayload } from './auth-edge';

/**
 * One-time pairing tokens for the desktop QR code. A token is valid for 5 minutes and can be used
 * once. Only a hash of the token is kept in memory. A server restart drops pending QR codes.
 */
const TTL_MS = 5 * 60 * 1000;
type Entry = { session: SessionPayload; expiresAt: number };
const g = globalThis as unknown as { __capturePairs?: Map<string, Entry> };
const store: Map<string, Entry> = g.__capturePairs ?? (g.__capturePairs = new Map());

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

export function createPairToken(session: SessionPayload): string {
  const now = Date.now();
  for (const [k, v] of store) if (v.expiresAt < now) store.delete(k);
  const token = randomBytes(24).toString('base64url');
  store.set(hashOf(token), { session, expiresAt: now + TTL_MS });
  return token;
}

/** Returns the session to sign in with, or null if the token is unknown, used or expired. */
export function redeemPairToken(token: string): SessionPayload | null {
  const key = hashOf(token);
  const entry = store.get(key);
  store.delete(key);
  if (!entry || entry.expiresAt < Date.now()) return null;
  return entry.session;
}
