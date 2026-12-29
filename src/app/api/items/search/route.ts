import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { getClientErp, type ErpConnection } from '@/lib/erp-config';

/** Make and vehicle come from the ERP item master (OMRC / OITM). Cached for 10 minutes per item. */
const erpCache = new Map<string, { at: number; info: { make: string | null; vehicle: string | null } | null }>();
const CACHE_MS = 10 * 60 * 1000;

async function erpItemInfo(erp: ErpConnection, clientId: string, itemCode: string) {
  const key = `${clientId}|${itemCode}`;
  const hit = erpCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.info;
  let info: { make: string | null; vehicle: string | null } | null = null;
  try {
    // The ERP's item search returns { data: [...] } with make, vehicle and stockQty per item.
    const res = await fetch(`${erp.baseUrl}/api/po/items/search?q=${encodeURIComponent(itemCode)}&page=1&pageSize=5`, {
      headers: { accept: 'application/json', [erp.header]: erp.key },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const data: any = await res.json();
      const rows: any[] = Array.isArray(data) ? data : data?.data ?? data?.rows ?? data?.items ?? [];
      const row = rows.find((r) => String(r.itemCode ?? '').trim() === itemCode);
      if (row) info = { make: row.make ? String(row.make) : null, vehicle: row.vehicle ? String(row.vehicle) : null };
    }
  } catch {
    info = null; // the ERP did not answer: show the item without make and vehicle
  }
  // Only a successful answer is cached. A failed call is retried next time, so the ERP's return is seen at once.
  if (info) erpCache.set(key, { at: Date.now(), info });
  return info;
}

/**
 * GET /api/items/search?invoiceId=...&q=...
 * Searches the item master of the invoice's client by internal code, internal description or
 * vendor code. Several words or codes (separated by spaces or commas) are combined: every term
 * must match one of the attributes, so "radia support" finds items that contain both.
 * Returns up to 25 distinct internal items. scope = all | code | desc. Used to map a line that is
 * not in the item master (the choice is saved via the line confirm endpoint).
 */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const invoiceId = req.nextUrl.searchParams.get('invoiceId') ?? '';
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim();
  const scopeParam = req.nextUrl.searchParams.get('scope') ?? 'all';
  const scope = scopeParam === 'code' || scopeParam === 'desc' ? scopeParam : 'all';
  if (!invoiceId) return NextResponse.json({ error: 'invoiceId is required' }, { status: 400 });
  if (q.length < 2) return NextResponse.json({ items: [] });

  const invoice = await prisma.invoice.findUnique({ where: { id: invoiceId }, select: { clientId: true } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (session.role !== 'SUPER_ADMIN' && invoice.clientId !== session.clientId) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }

  // Each term must match at least one of the attributes in the chosen scope (AND across terms).
  const terms = q.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean).slice(0, 6);
  if (terms.length === 0) return NextResponse.json({ items: [] });
  const termMatch = (t: string) => {
    const contains = { contains: t, mode: 'insensitive' as const };
    if (scope === 'code') return { OR: [{ internalCode: contains }, { matchAttribute: contains }] };
    if (scope === 'desc') return { OR: [{ internalDesc: contains }] };
    return { OR: [{ internalCode: contains }, { internalDesc: contains }, { matchAttribute: contains }] };
  };

  const rows = await prisma.itemMaster.findMany({
    where: {
      clientId: invoice.clientId,
      AND: terms.map(termMatch),
    },
    orderBy: { internalCode: 'asc' },
    take: 200,
  });

  // One entry per internal item (the master can hold several vendor codes for the same item).
  // Part no. = the printed part numbers that this client's vendors use for the item.
  const partsByItem = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!partsByItem.has(r.internalCode)) partsByItem.set(r.internalCode, new Set());
    if (r.matchAttribute) partsByItem.get(r.internalCode)!.add(r.matchAttribute);
  }
  const seen = new Set<string>();
  const items: { internalCode: string; internalDesc: string; partNos: string[]; make: string | null; vehicle: string | null; pendingQty: number; pendingPos: string[] }[] = [];
  for (const r of rows) {
    if (seen.has(r.internalCode)) continue;
    seen.add(r.internalCode);
    items.push({
      internalCode: r.internalCode,
      internalDesc: r.internalDesc,
      partNos: [...(partsByItem.get(r.internalCode) ?? [])],
      make: null,
      vehicle: null,
      pendingQty: 0,
      pendingPos: [],
    });
    if (items.length >= 25) break;
  }

  // Pending PO = open qty of the item on the client's synced PO lines (any vendor synced so far).
  // A PO line's description starts with the item code ("321270 · name"), so match that.
  const codes = items.map((it) => it.internalCode);
  const pendingByItem = new Map<string, { qty: number; pos: Set<string> }>();
  if (codes.length > 0) {
    const poLines = await prisma.purchaseOrderLine.findMany({
      where: {
        purchaseOrder: { clientId: invoice.clientId },
        OR: codes.flatMap((c) => [{ itemDescription: c }, { itemDescription: { startsWith: c + ' ' } }]),
      },
      select: { openQty: true, itemDescription: true, purchaseOrder: { select: { poNumber: true } } },
    });
    for (const pl of poLines) {
      const open = Number(pl.openQty) || 0;
      if (open <= 0) continue;
      const code = (pl.itemDescription ?? '').split(' ')[0];
      if (!codes.includes(code)) continue;
      const cur = pendingByItem.get(code) ?? { qty: 0, pos: new Set<string>() };
      cur.qty += open;
      cur.pos.add(pl.purchaseOrder.poNumber);
      pendingByItem.set(code, cur);
    }
    for (const it of items) {
      const pend = pendingByItem.get(it.internalCode);
      it.pendingQty = pend ? pend.qty : 0;
      it.pendingPos = pend ? [...pend.pos] : [];
    }
  }

  // Add make and vehicle from the ERP, if the ERP connection is set up.
  const erp = await getClientErp(invoice.clientId);
  if (erp && items.length > 0) {
    await Promise.all(items.map(async (it) => {
      const info = await erpItemInfo(erp, invoice.clientId, it.internalCode);
      if (info) { it.make = info.make; it.vehicle = info.vehicle; }
    }));
  }
  return NextResponse.json({ items });
}
