import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { syncVendorCodes } from '@/lib/erp-vendors';

/**
 * POST /api/erp-vendors/sync  { clientId? }  — copies the ERP vendor master now, the same job the
 * scheduler runs. SUPER_ADMIN can pass any clientId; CLIENT_ADMIN syncs their own client only.
 */
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ ok: false, error: 'Not authenticated' }, { status: 401 });
  if (session.role !== 'SUPER_ADMIN' && session.role !== 'CLIENT_ADMIN') {
    return NextResponse.json({ ok: false, error: 'Not allowed' }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as { clientId?: string };
  const clientId = session.role === 'SUPER_ADMIN' ? body.clientId : session.clientId;
  if (!clientId) return NextResponse.json({ ok: false, error: 'clientId is required' }, { status: 400 });

  const r = await syncVendorCodes(clientId);
  if (!r.ok) return NextResponse.json({ ok: false, error: r.reason }, { status: 502 });
  return NextResponse.json(r, { headers: { 'Cache-Control': 'no-store' } });
}
