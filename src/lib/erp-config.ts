import crypto from 'crypto';
import dns from 'dns';
import net from 'net';
import { prisma } from '@/lib/prisma';

/**
 * Per-client ERP connection. Stored in Client.erpConfig as JSON:
 * { baseUrl, header, keyEnc }. The key is encrypted with AES-256-GCM using ERP_CONFIG_KEY
 * (a 32-byte base64 value kept only in the server env file). It is never returned to a browser.
 */
export type ErpConnection = { baseUrl: string; header: string; key: string };
export type Stored = { baseUrl?: string; header?: string; keyEnc?: string };

const DEFAULT_HEADER = 'X-Api-Key';

function encKey(): Buffer {
  const b64 = process.env.ERP_CONFIG_KEY;
  if (!b64) throw new Error('ERP_CONFIG_KEY is not set on the server');
  const k = Buffer.from(b64, 'base64');
  if (k.length !== 32) throw new Error('ERP_CONFIG_KEY must be 32 random bytes, base64 encoded');
  return k;
}

export function encryptKey(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join(':');
}

export function decryptKey(s: string): string {
  const [ivB, tagB, encB] = s.split(':').map((x) => Buffer.from(x, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', encKey(), ivB);
  d.setAuthTag(tagB);
  return Buffer.concat([d.update(encB), d.final()]).toString('utf8');
}

export function cleanBaseUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(String(raw || '').trim()); } catch (e) { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  return u.origin;
}

export function cleanHeader(raw: unknown): string | null {
  const h = String(raw ?? '').trim() || DEFAULT_HEADER;
  return /^[A-Za-z0-9-]{1,40}$/.test(h) ? h : null;
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    return p[0] === 0 || p[0] === 10 || p[0] === 127 || (p[0] === 169 && p[1] === 254) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || p[0] >= 224;
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:');
  }
  return true;
}

/** Only public addresses. Never our own server or an internal network. */
export async function hostAllowed(hostname: string): Promise<boolean> {
  if (!hostname || /^localhost$/i.test(hostname) || /\.(local|internal|localhost)$/i.test(hostname)) return false;
  if (net.isIP(hostname)) return !isPrivateIp(hostname);
  try {
    const addrs = await dns.promises.lookup(hostname, { all: true });
    return addrs.length > 0 && addrs.every((a) => !isPrivateIp(a.address));
  } catch (e) { return false; }
}

export function readStored(erpConfig: unknown): Stored {
  return erpConfig && typeof erpConfig === 'object' ? (erpConfig as Stored) : {};
}

/** What the browser may see: the address, the header name, and whether a key is saved. Never the key. */
export function publicErp(erpConfig: unknown) {
  const s = readStored(erpConfig);
  return { erpBaseUrl: s.baseUrl ?? null, erpHeader: s.header ?? DEFAULT_HEADER, erpKeySaved: !!s.keyEnc };
}

export async function getClientErp(clientId: string): Promise<ErpConnection | null> {
  const c = await prisma.client.findUnique({ where: { id: clientId }, select: { erpConfig: true } });
  const s = readStored(c?.erpConfig);
  if (!s.baseUrl || !s.keyEnc) return null;
  return { baseUrl: s.baseUrl, header: s.header || DEFAULT_HEADER, key: decryptKey(s.keyEnc) };
}
