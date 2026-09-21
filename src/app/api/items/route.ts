import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/**
 * Item master CRUD (Q4/Q6). Bulk upsert via POST is the primary path — matches
 * "Excel upload" workflows; a UI can wrap this with a parsed spreadsheet.
 * body: { clientId, items: [{ matchAttribute, internalCode, internalDesc }] }
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const body = await req.json();
  // CLIENT_STAFF can only ever write their own client's item master.
  const clientId = session.role === 'CLIENT_STAFF' ? session.clientId : body.clientId;
  const { items } = body;
  if (!clientId || !Array.isArray(items)) {
    return NextResponse.json({ error: 'clientId and items[] are required' }, { status: 400 });
  }

  const results = await Promise.all(
    items.map((it: { matchAttribute: string; internalCode: string; internalDesc: string }) =>
      prisma.itemMaster.upsert({
        where: { clientId_matchAttribute: { clientId, matchAttribute: it.matchAttribute.trim() } },
        update: { internalCode: it.internalCode, internalDesc: it.internalDesc },
        create: { clientId, matchAttribute: it.matchAttribute.trim(), internalCode: it.internalCode, internalDesc: it.internalDesc },
      }),
    ),
  );

  return NextResponse.json({ upserted: results.length });
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const requestedClientId = req.nextUrl.searchParams.get('clientId');
  const clientId = session.role === 'CLIENT_STAFF' ? session.clientId : requestedClientId;
  if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });
  const items = await prisma.itemMaster.findMany({ where: { clientId } });
  return NextResponse.json({ items });
}
