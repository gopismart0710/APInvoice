/**
 * Calls to Dhanam's ERP API (vendor master + PO retrieval).
 * Settings come from the server env file: DHANAM_API_BASE_URL and DHANAM_API_KEY.
 * Auth header: "x-api-key: <key>" (tested on the server: Dhanam returns 401 for Bearer, 200 for x-api-key).
 */
export async function dhanamFetch(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; data: any }> {
  const base = process.env.DHANAM_API_BASE_URL;
  const key = process.env.DHANAM_API_KEY;
  if (!base || !key) throw new Error('Dhanam API is not configured (DHANAM_API_BASE_URL / DHANAM_API_KEY missing)');
  const res = await fetch(base.replace(/\/$/, '') + path, {
    method: init.method ?? 'GET',
    headers: { 'x-api-key': key, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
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
