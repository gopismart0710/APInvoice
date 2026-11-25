import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { dhanamFetch } from '@/lib/dhanam';

/**
 * POST /api/po/sync[?clientId=...]
 * Pulls open POs from Dhanam for every LOCAL vendor of the client (all pages).
 * Each PO and PO line is stored by (client, poNumber) and (PO, poLineNo), so re-running is safe.
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });
  const clientId = session.role === 'SUPER_ADMIN' ? req.nextUrl.searchParams.get('clientId') ?? session.clientId : session.clientId;
  if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });

  const vendors = await prisma.vendor.findMany({ where: { clientId, vendorType: 'LOCAL', vendorCode: { not: null } } });
  let posSaved = 0;
  let linesSaved = 0;
  const problems: string[] = [];

  for (const v of vendors) {
    try {
      let page = 1;
      for (;;) {
        const { status, data } = await dhanamFetch(
          `/api/po?vendorCode=${encodeURIComponent(v.vendorCode!)}&status=OPEN&page=${page}&pageSize=500`,
        );
        if (status !== 200) { problems.push(`${v.name}: Dhanam returned ${status}`); break; }

        for (const po of data.pos ?? []) {
          const header = await prisma.purchaseOrder.upsert({
            where: { clientId_poNumber: { clientId, poNumber: String(po.poNumber) } },
            create: { clientId, vendorCode: v.vendorCode!, poNumber: String(po.poNumber), poDate: po.poDate ?? null, erpLastModified: po.lastModified ?? null },
            update: { vendorCode: v.vendorCode!, poDate: po.poDate ?? null, erpLastModified: po.lastModified ?? null, syncedAt: new Date() },
          });
          posSaved++;
          for (const l of po.lines ?? []) {
            const row = {
              itemDescription: l.itemDescription ?? null,
              uom: l.uom ?? null,
              orderedQty: String(l.orderedQty ?? '0'),
              receivedQty: String(l.receivedQty ?? '0'),
              openQty: String(l.openQty ?? '0'),
              rate: String(l.rate ?? '0'),
              erpLastModified: l.lastModified ?? null,
            };
            await prisma.purchaseOrderLine.upsert({
              where: { purchaseOrderId_poLineNo: { purchaseOrderId: header.id, poLineNo: Number(l.poLineNo) } },
              create: { purchaseOrderId: header.id, poLineNo: Number(l.poLineNo), ...row },
              update: row,
            });
            linesSaved++;
          }
        }
        if (!data.hasMore) break;
        page++;
        if (page > 200) { problems.push(`${v.name}: stopped after 200 pages`); break; }
      }
    } catch (e) {
      problems.push(`${v.name}: ${e instanceof Error ? e.message : 'failed'}`);
    }
  }

  return NextResponse.json({ vendors: vendors.length, posSaved, linesSaved, problems });
}
