import type { ErpConnection } from './erp-config';

/**
 * Calls to a client's ERP API. The address, header name and key come from that client's
 * saved settings (Admin > Clients), not from the server environment file.
 */
export async function dhanamFetch(erp: ErpConnection, path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; data: any }> {
  const res = await fetch(erp.baseUrl.replace(/\/$/, '') + path, {
    method: init.method ?? 'GET',
    headers: { [erp.header]: erp.key, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

/** Qty and rate are stored as text. Compare as numbers. */
export const num = (v: string | null | undefined) => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};
