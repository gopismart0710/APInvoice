import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { dhanamFetch, num } from '@/lib/dhanam';
import { getClientErp } from '@/lib/erp-config';

const norm = (s: string | null | undefined) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Accepts a plain array, or an object with the list under `key` (as in the follow-up app's spec). */
function listOf(data: any, key: string): any[] {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.[key])) return data[key];
  if (Array.isArray(data?.data)) return data.data;
  return [];
}

/**
 * POST /api/po/sync[?clientId=...]
 * Pulls from Dhanam (same endpoints the PO Follow-up app uses, see docs/ERP-API-SPEC.md):
 *  1. GET /api/vendors      : Dhanam vendor master. Linked to our vendors by name (no GSTIN there yet).
 *  2. GET /api/po/open-lines: open PO lines. Stored per PO number and line number.
 * Open quantity = qty - grpoQty - closedQty. Lines that drop out of the snapshot are set to 0 open.
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });
  const clientId = session.role === 'SUPER_ADMIN' ? req.nextUrl.searchParams.get('clientId') ?? session.clientId : session.clientId;
  if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });

  const vendorId = req.nextUrl.searchParams.get('vendorId');
  let onlyVendor: { id: string; vendorCode: string | null } | null = null;
  if (vendorId) {
    onlyVendor = await prisma.vendor.findFirst({ where: { id: vendorId, clientId }, select: { id: true, vendorCode: true } });
    if (!onlyVendor) return NextResponse.json({ error: 'Vendor not found' }, { status: 404 });
  }

  const erp = await getClientErp(clientId);
  if (!erp) return NextResponse.json({ error: 'Connect this client\'s ERP first (Admin > Clients: ERP address, header and key).' }, { status: 409 });

  // 1. Vendor master
  const vRes = await dhanamFetch(erp, '/api/po/vendors');
  if (vRes.status !== 200) return NextResponse.json({ error: `Dhanam vendor master returned ${vRes.status}`, detail: vRes.data }, { status: 502 });
  const dVendors = listOf(vRes.data, 'vendors');
  const ourVendors = await prisma.vendor.findMany({ where: { clientId } });
  const linkedCodes = new Set<string>();
  let vendorsLinked = 0;
  const unlinkedDhanam: string[] = [];
  const ambiguous: string[] = [];
  const dRaw = dVendors
    .map((dv: any) => ({ code: String(dv.vendorCode ?? '').trim(), name: String(dv.vendorName ?? '').trim() }))
    .filter((d: { code: string }) => d.code);
  for (const v of ourVendors) {
    const vUpper = String(v.name ?? '').trim().toUpperCase();
    const exact = dRaw.filter((d) => norm(d.name) === norm(v.name));
    let pick: { code: string; name: string } | null = null;
    let how = 'FROM DHANAM';
    if (exact.length === 1) {
      pick = exact[0];
    } else if (exact.length > 1) {
      ambiguous.push(`${v.name}: ${exact.length} Dhanam codes have this exact name`);
      continue;
    } else {
      // Dhanam name = our name + a place suffix, e.g. "A.L.A. PRODUCTZ-CBE"
      const suffix = dRaw.filter((d) => {
        const dn = d.name.toUpperCase();
        return vUpper.length >= 4 && dn.startsWith(vUpper) && dn.length > vUpper.length && (dn[vUpper.length] === '-' || dn[vUpper.length] === ' ');
      });
      if (suffix.length === 1) {
        pick = suffix[0];
        how = 'FROM DHANAM (suffix match)';
      } else if (suffix.length > 1) {
        ambiguous.push(`${v.name}: several Dhanam names start with it`);
        continue;
      }
    }
    if (!pick) continue;
    linkedCodes.add(pick.code);
    if (v.vendorCode !== pick.code || v.erpStatus !== how) {
      await prisma.vendor.update({ where: { id: v.id }, data: { vendorCode: pick.code, erpStatus: how } });
    }
    vendorsLinked++;
  }
  for (const d of dRaw) if (!linkedCodes.has(d.code)) unlinkedDhanam.push(`${d.code} ${d.name}`.trim());

  if (!onlyVendor) {
    return NextResponse.json({ dhanamVendors: dVendors.length, vendorsLinked, unlinkedDhanamVendors: unlinkedDhanam.slice(0, 50), ambiguousVendors: ambiguous, posSaved: 0, linesSaved: 0, linesClosed: 0, note: 'Vendor list refreshed. Open the invoice and press Sync POs to load that vendor\'s PO lines.' });
  }
  if (!onlyVendor.vendorCode) {
    return NextResponse.json({ error: 'This vendor has no Dhanam code yet. Check the vendor name matches the Dhanam vendor master, then sync again.' }, { status: 400 });
  }
  const code = onlyVendor.vendorCode;

  // 2. Open PO lines for this vendor only
  const pRes = await dhanamFetch(erp, '/api/po/vendor-open-lines?vendorCode=' + encodeURIComponent(code));
  if (pRes.status !== 200) return NextResponse.json({ error: `Dhanam PO lines returned ${pRes.status}`, detail: pRes.data }, { status: 502 });
  const lines = listOf(pRes.data, 'lines');

  let posSaved = 0;
  let linesSaved = 0;
  const seen = new Set<string>();
  for (const l of lines) {
    const poNumber = String(l.poNo ?? '').trim();
    const vendorCode = String(l.vendorCode ?? '').trim();
    if (!poNumber || !vendorCode) continue;
    const header = await prisma.purchaseOrder.upsert({
      where: { clientId_poNumber: { clientId, poNumber } },
      create: { clientId, vendorCode, poNumber, poDate: l.poDate ?? null, erpLastModified: null },
      update: { vendorCode, poDate: l.poDate ?? null, syncedAt: new Date() },
    });
    posSaved++;
    const closed = l.lineStatus === 'C';
    const qty = num(String(l.qty ?? 0));
    const grpo = num(String(l.grpoQty ?? 0));
    const closedQty = num(String(l.closedQty ?? 0));
    const open = closed ? 0 : Math.max(0, qty - grpo - closedQty);
    const row = {
      itemDescription: [l.itemCode, l.itemName].filter(Boolean).join(' · ') || null,
      uom: null,
      orderedQty: String(qty),
      receivedQty: String(grpo),
      openQty: String(open),
      rate: String(l.rate ?? 0),
      erpLastModified: null,
    };
    const lineNo = Number(l.lineNo ?? 0);
    await prisma.purchaseOrderLine.upsert({
      where: { purchaseOrderId_poLineNo: { purchaseOrderId: header.id, poLineNo: lineNo } },
      create: { purchaseOrderId: header.id, poLineNo: lineNo, ...row },
      update: row,
    });
    seen.add(`${header.id}|${lineNo}`);
    linesSaved++;
  }

  // Lines missing from the snapshot are closed in Dhanam: keep them (invoices may point at them), with 0 open.
  // Only ids are loaded (not whole PO trees) and closed in batches, to keep memory low on large histories.
  let linesClosed = 0;
  const toClose: string[] = [];
  let cursor: string | undefined = undefined;
  for (;;) {
    const page: { id: string; openQty: string; poLineNo: number; purchaseOrderId: string }[] = await prisma.purchaseOrderLine.findMany({
      where: { purchaseOrder: { clientId, vendorCode: code }, openQty: { not: '0' } },
      select: { id: true, openQty: true, poLineNo: true, purchaseOrderId: true },
      take: 1000,
      orderBy: { id: 'asc' },
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (page.length === 0) break;
    for (const pl of page) {
      if (!seen.has(`${pl.purchaseOrderId}|${pl.poLineNo}`)) toClose.push(pl.id);
    }
    cursor = page[page.length - 1].id;
    if (page.length < 1000) break;
  }
  for (let i = 0; i < toClose.length; i += 500) {
    const chunk = toClose.slice(i, i + 500);
    const r = await prisma.purchaseOrderLine.updateMany({ where: { id: { in: chunk } }, data: { openQty: '0' } });
    linesClosed += r.count;
  }

  return NextResponse.json({
    dhanamVendors: dVendors.length,
    vendorsLinked,
    unlinkedDhanamVendors: unlinkedDhanam.slice(0, 50),
    posSaved,
    linesSaved,
    linesClosed,
  });
}
