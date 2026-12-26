import { prisma } from '@/lib/prisma';
import { getClientErp } from '@/lib/erp-config';

/**
 * Daily copy of the ERP vendor master.
 * 1. Saves the whole ERP vendor list (ErpVendor) so the vendor search can find any ERP vendor,
 *    including ones that have no invoice yet.
 * 2. Fills Vendor.vendorCode for each local vendor whose GSTIN matches exactly one ERP vendor.
 *    The ERP's gstin field can hold several GST numbers separated by commas, so each one is matched separately.
 * 3. Sets the local vendor name to the ERP vendor name (the name SAP uses) for every linked vendor.
 * Vendors matching none or several ERP vendors are left alone. Local (PO-matched) vendors are skipped.
 */

type ErpVendorRow = { vendorCode: string; vendorName: string; gstins: string[]; gstinText: string };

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
      const gstinText = String(r.gstin ?? '').split(',').map((g) => g.trim().toUpperCase()).filter(Boolean).join(',');
      out.push({
        vendorCode,
        vendorName: String(r.vendorName ?? '').trim(),
        gstins: gstinText ? gstinText.split(',') : [],
        gstinText,
      });
    }
    if (rows.length < PAGE_SIZE) break;
  }
  return out;
}

/**
 * Takes the ERP name and code for a vendor automatically, when its GSTIN matches exactly one ERP vendor
 * in the stored copy. Vendor type is left as it is. Does nothing when there is no match or several matches.
 */
export async function linkErpName<T extends { id: string; gstin: string; name: string; vendorCode: string | null; vendorType?: string | null }>(
  clientId: string,
  v: T,
): Promise<T> {
  const g = v.gstin.trim().toUpperCase();
  if (!g) return v;
  const rows = await prisma.erpVendor.findMany({
    where: { clientId, gstins: { contains: g } },
    select: { vendorCode: true, vendorName: true, gstins: true },
  });
  const hits = rows.filter((r: { gstins: string }) => r.gstins.split(',').includes(g));
  if (hits.length !== 1) return v;
  const h = hits[0];
  // Local (PO-matched) vendors: name only. Their code is not touched.
  const isLocal = v.vendorType === 'LOCAL';
  if (h.vendorName === v.name && (isLocal || h.vendorCode === v.vendorCode)) return v;
  const updated = await prisma.vendor.update({
    where: { id: v.id },
    data: isLocal ? { name: h.vendorName } : { name: h.vendorName, vendorCode: h.vendorCode },
  });
  return { ...v, name: updated.name, vendorCode: updated.vendorCode };
}

export type VendorSyncResult =
  | { ok: true; erpVendors: number; filled: number; alreadySet: number; noMatch: number; multipleMatch: number; renamed: number }
  | { ok: false; reason: string };

export async function syncVendorCodes(clientId: string): Promise<VendorSyncResult> {
  const erp = await getClientErp(clientId);
  if (!erp) return { ok: false, reason: 'ERP connection is not set up for this client' };

  const fetched = await fetchErpVendors(erp.baseUrl, erp.header, erp.key);

  // One row per ERP vendor code (the ERP can repeat a code; the last row wins)
  const byCode = new Map<string, ErpVendorRow>();
  for (const v of fetched) byCode.set(v.vendorCode, v);
  const erpVendors = [...byCode.values()];

  // Replace the stored copy in one transaction, so search never sees a half-written list
  await prisma.$transaction([
    prisma.erpVendor.deleteMany({ where: { clientId } }),
    prisma.erpVendor.createMany({
      data: erpVendors.map((v) => ({
        clientId,
        vendorCode: v.vendorCode,
        vendorName: v.vendorName,
        gstins: v.gstinText,
      })),
    }),
  ]);

  // GSTIN -> the ERP vendor codes that carry it; code -> ERP name
  const codesByGstin = new Map<string, Set<string>>();
  const nameByCode = new Map<string, string>();
  for (const v of erpVendors) {
    nameByCode.set(v.vendorCode, v.vendorName);
    for (const g of v.gstins) {
      if (!codesByGstin.has(g)) codesByGstin.set(g, new Set());
      codesByGstin.get(g)!.add(v.vendorCode);
    }
  }

  const locals = await prisma.vendor.findMany({
    where: { clientId },
    select: { id: true, gstin: true, name: true, vendorCode: true, vendorType: true },
  });

  let filled = 0;
  let alreadySet = 0;
  let noMatch = 0;
  let multipleMatch = 0;
  let renamed = 0;
  for (const v of locals) {
    const isLocal = v.vendorType === 'LOCAL';
    // Non-local vendors that already carry a code: keep the code, take the ERP name
    if (!isLocal && v.vendorCode) {
      alreadySet++;
      const erpName = nameByCode.get(v.vendorCode);
      if (erpName && erpName !== v.name) {
        await prisma.vendor.update({ where: { id: v.id }, data: { name: erpName } });
        renamed++;
      }
      continue;
    }
    const codes = [...(codesByGstin.get(v.gstin.trim().toUpperCase()) ?? [])];
    if (codes.length === 1) {
      const code = codes[0];
      const erpName = nameByCode.get(code) || v.name;
      if (isLocal) {
        // PO-matched (local) vendors: name only. Their code and type are not touched.
        if (erpName !== v.name) {
          await prisma.vendor.update({ where: { id: v.id }, data: { name: erpName } });
          renamed++;
        }
      } else {
        await prisma.vendor.update({ where: { id: v.id }, data: { vendorCode: code, name: erpName } });
        filled++;
      }
    } else if (codes.length > 1) {
      multipleMatch++;
    } else {
      noMatch++;
    }
  }
  return { ok: true, erpVendors: erpVendors.length, filled, alreadySet, noMatch, multipleMatch, renamed };
}
