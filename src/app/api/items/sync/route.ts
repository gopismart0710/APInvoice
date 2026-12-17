import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { syncItemMaster } from '@/lib/erp-items';

/** POST /api/items/sync — "Sync items now": pulls the ERP item list into the item master. */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins cannot sync items' }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const clientId = session.role !== 'SUPER_ADMIN' ? session.clientId : String(body.clientId ?? '');
  if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });
  try {
    const result = await syncItemMaster(clientId);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Item sync failed' }, { status: 502 });
  }
}
