// Single sign-on from Trustline Admin Hub (admin.trustline.solutions).
//
// The hub sends the browser to /sso/trustline?token=... with a signed (HS256),
// single-use pass that is valid for 60 seconds and only for this tool. Same
// format as the other Trustline tools (TGarage, TRecon), verified here with jose,
// which TInvoice already uses for its own session cookie.
//
// Railway variable: TRUSTLINE_SSO_SECRET — must match the hub's value exactly.
import { jwtVerify } from 'jose';

export const SSO_TOOL_ID = 'tinvoice';

export interface HubAdmin {
  email: string;
  role: 'platform_admin';
}

// Each pass works only once. Kept in memory — fine for a single Railway instance,
// and a pass expires after 60 seconds anyway.
const g = globalThis as unknown as { __trustlineUsedPasses?: Map<string, number> };
const usedPasses = (g.__trustlineUsedPasses ??= new Map<string, number>());

export async function verifyHubPass(token: string | null): Promise<{ admin?: HubAdmin; error?: string }> {
  const secretString = process.env.TRUSTLINE_SSO_SECRET || '';
  if (secretString.length < 32) return { error: 'TRUSTLINE_SSO_SECRET not set' };
  if (!token) return { error: 'missing' };

  let payload: Record<string, unknown>;
  try {
    ({ payload } = await jwtVerify(token, new TextEncoder().encode(secretString), {
      algorithms: ['HS256'],
      issuer: 'trustline-admin',
      audience: SSO_TOOL_ID,
    }));
  } catch (e) {
    return { error: (e as { code?: string }).code || 'invalid' };
  }

  const now = Math.floor(Date.now() / 1000);
  const iat = Number(payload.iat);
  const exp = Number(payload.exp);
  if (!iat || !exp || iat > now + 30 || exp - iat > 300) return { error: 'bad-time' };
  if (payload.role !== 'platform_admin' || typeof payload.email !== 'string') return { error: 'bad-claims' };

  const jti = typeof payload.jti === 'string' ? payload.jti : '';
  for (const [k, e] of usedPasses) if (e < now) usedPasses.delete(k);
  if (!jti || usedPasses.has(jti)) return { error: 'already-used' };
  usedPasses.set(jti, exp);

  return { admin: { email: payload.email.toLowerCase(), role: 'platform_admin' } };
}
