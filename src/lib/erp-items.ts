import { prisma } from '@/lib/prisma';
import { getClientErp } from '@/lib/erp-config';

/**
 * Syncs the ERP item list into the item master (on demand, from the "Sync items now" button).
 *
 * The ERP item list (GET /api/ItemSnapshot) needs a vendorCode parameter, but it ignores the value:
 * any value returns every item. ITEM_LIST_VENDOR_PARAM is that value.
 *
 * For each ERP item with printed part numbers (partNo, partNo1, partNo2):
 *  - a new printed number is added to the item master, so an invoice line with that number matches;
 *  - an existing row for the same item keeps its match, and its description is refreshed from the ERP;
 *  - a printed number already linked to a DIFFERENT item is never overwritten: it is listed for review;
 *  - a printed number that two ERP items share is skipped and listed for review.
 */

const ITEM_LIST_VENDOR_PARAM = 'ZZZZ';
const PAGE_SIZE = 500;
const MAX_PAGES = 200;
const MIN_PART_LENGTH = 4;

export type ItemSyncResult = {
  itemsRead: number;
  withPartNo: number;
  added: number;
  descriptionsUpdated: number;
  alreadyMatched: number;
  conflicts: { partNo: string; detail: string }[];
  finishedAt: string;
};

type ErpItem = { itemCode: string; itemName: string; partNos: string[] };

/** The part-number form the item master stores: spaces removed, as the matcher does. */
export function compactPartNo(v: unknown): string {
  return String(v ?? '').replace(/\s+/g, '');
}

async function readAllItems(baseUrl: string, header: string, key: string): Promise<ErpItem[]> {
  const items: ErpItem[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = `${baseUrl}/api/ItemSnapshot?vendorCode=${ITEM_LIST_VENDOR_PARAM}&page=${page}&pageSize=${PAGE_SIZE}`;
    const res = await fetch(url, {
      headers: { accept: 'application/json', [header]: key },
      cache: 'no-store',
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw new Error(`The ERP answered HTTP ${res.status} on page ${page}.`);
    const data: any = await res.json();
    const rows: any[] = Array.isArray(data?.rows) ? data.rows : [];
    for (const r of rows) {
      const itemCode = String(r.itemCode ?? '').trim();
      if (!itemCode) continue;
      const partNos = [...new Set([r.partNo, r.partNo1, r.partNo2].map(compactPartNo).filter((p) => p.length >= MIN_PART_LENGTH))];
      items.push({ itemCode, itemName: String(r.itemName ?? '').trim(), partNos });
    }
    if (!data?.hasMore || rows.length === 0) break;
  }
  return items;
}

export async function syncItemMaster(clientId: string): Promise<ItemSyncResult> {
  const erp = await getClientErp(clientId);
  if (!erp) throw new Error('The ERP connection is not set up (Settings › SAP data).');

  const items = await readAllItems(erp.baseUrl, erp.header, erp.key);

  // Which ERP items claim each printed number.
  const claims = new Map<string, Set<string>>();
  for (const it of items) {
    for (const p of it.partNos) {
      if (!claims.has(p)) claims.set(p, new Set());
      claims.get(p)!.add(it.itemCode);
    }
  }

  const existing = await prisma.itemMaster.findMany({
    where: { clientId },
    select: { id: true, matchAttribute: true, internalCode: true, internalDesc: true },
  });
  const byAttr = new Map(existing.map((r) => [r.matchAttribute, r]));
  const nameByCode = new Map(items.map((it) => [it.itemCode, it.itemName]));

  const conflicts: { partNo: string; detail: string }[] = [];
  let added = 0;
  let alreadyMatched = 0;
  const toCreate: { clientId: string; matchAttribute: string; internalCode: string; internalDesc: string }[] = [];

  for (const [partNo, codes] of claims) {
    if (codes.size > 1) {
      conflicts.push({ partNo, detail: `shared by ERP items ${[...codes].join(', ')}` });
      continue;
    }
    const itemCode = [...codes][0];
    const row = byAttr.get(partNo);
    if (row) {
      if (row.internalCode === itemCode) alreadyMatched++;
      else conflicts.push({ partNo, detail: `already matched to item ${row.internalCode}; ERP says ${itemCode}` });
      continue;
    }
    toCreate.push({ clientId, matchAttribute: partNo, internalCode: itemCode, internalDesc: nameByCode.get(itemCode) || itemCode });
  }

  if (toCreate.length) {
    const created = await prisma.itemMaster.createMany({ data: toCreate, skipDuplicates: true });
    added = created.count;
  }

  // Refresh descriptions of items already in the master, when the ERP name is different.
  let descriptionsUpdated = 0;
  const toFix = existing.filter((r) => {
    const name = nameByCode.get(r.internalCode);
    return name && name !== r.internalDesc;
  });
  for (const r of toFix) {
    await prisma.itemMaster.update({ where: { id: r.id }, data: { internalDesc: nameByCode.get(r.internalCode)! } });
    descriptionsUpdated++;
  }

  return {
    itemsRead: items.length,
    withPartNo: items.filter((it) => it.partNos.length > 0).length,
    added,
    descriptionsUpdated,
    alreadyMatched,
    conflicts: conflicts.slice(0, 200),
    finishedAt: new Date().toISOString(),
  };
}
