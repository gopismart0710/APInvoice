import { prisma } from '@/lib/prisma';
import { getClientErp } from '@/lib/erp-config';

/**
 * Daily copy of the ERP vendor master. Fills Vendor.vendorCode for each local vendor whose GSTIN
 * matches exactly one ERP vendor. The ERP's gstin field can hold several GST numbers separated by
 * commas, so each one is matched separately. Vendors matching none or several ERP vendors are left
 * alone. Local (PO-matched) vendors are skipped.
 */

type ErpVendorRow = { vendorCode: string; vendorName: string; gstins: string[] };

const PAGE_SIZE = 5000;

export async function fetchErpVendors(baseUrl: string, header: string, key: string): Promise<ErpVendorRow[]> {
  const out: ErpVendorRow[] = [];
  for (let page = 1; page <= 50; page++) {
    const url = `${baseUrl}/api/VendorLedger/vendors?recoRequired=Y&page=${page}&pageSize=${PAGE_SIZE}`;
    const res = await fetch(url, {
      headers: { accept: 'application/json', [header]: key },
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`ERP vendor list returned HTTP ${res.status}`);
    const data = await res.json();
    const rows: unknown[] = Array.isArray(data?.rows) ? data.rows : [];
    for (const r of rows as Record<string, unknown>[]) {
      const vendorCode = String(r.vendorCode ?? '').trim();
      if (!vendorCode) continue;
      const gstins = String(r.gstin ?? '')
        .split(',')
        .map((g) => g.trim().toUpperCase())
        .filter(Boolean);
      out.push({ vendorCode, vendorName: String(r.vendorName ?? ''), gstins });
    }
    if (rows.length < PAGE_SIZE) break;
  }
  return out;
}

export type VendorSyncResult =
  | { ok: true; erpVendors: number; filled: number; alreadySet: number; noMatch: number; multipleMatch: number }
  | { ok: false; reason: string };

export async function syncVendorCodes(clientId: string): Promise<VendorSyncResult> {
  const erp = await getClientErp(clientId);
  if (!erp) return { ok: false, reason: 'ERP connection is not set up for this client' };

  const erpVendors = await fetchErpVendors(erp.baseUrl, erp.header, erp.key);

  // GSTIN -> the ERP vendor codes that carry it
  const codesByGstin = new Map<string, Set<string>>();
  for (const v of erpVendors) {
    for (const g of v.gstins) {
      if (!codesByGstin.has(g)) codesByGstin.set(g, new Set());
      codesByGstin.get(g)!.add(v.vendorCode);
    }
  }

  const locals = await prisma.vendor.findMany({
    where: { clientId, vendorType: { not: 'LOCAL' } },
    select: { id: true, gstin: true, vendorCode: true },
  });

  let filled = 0;
  let alreadySet = 0;
  let noMatch = 0;
  let multipleMatch = 0;
  for (const v of locals) {
    if (v.vendorCode) { alreadySet++; continue; }
    const codes = [...(codesByGstin.get(v.gstin.trim().toUpperCase()) ?? [])];
    if (codes.length === 1) {
      await prisma.vendor.update({ where: { id: v.id }, data: { vendorCode: codes[0] } });
      filled++;
    } else if (codes.length > 1) {
      multipleMatch++;
    } else {
      noMatch++;
    }
  }
  return { ok: true, erpVendors: erpVendors.length, filled, alreadySet, noMatch, multipleMatch };
}
