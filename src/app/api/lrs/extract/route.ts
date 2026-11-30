import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { extractLr, normName } from '@/lib/lr-extraction';

const WRITE_ROLES = ['SUPER_ADMIN', 'CLIENT_ADMIN', 'CLIENT_STAFF'];

/** POST — read an LR photo/PDF. body: { base64, mimeType }. Nothing is saved; staff check then save. */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session?.clientId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!WRITE_ROLES.includes(session.role)) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  if (!body.base64 || !body.mimeType) return NextResponse.json({ error: 'No file received.' }, { status: 400 });

  try {
    const fields = await extractLr(String(body.base64), String(body.mimeType));

    // Match the transporter against the vendor master (T-code).
    const vendors = await prisma.vendor.findMany({
      where: { clientId: session.clientId },
      select: { name: true, vendorCode: true },
    });
    const want = normName(fields.transporterName);
    const hits = want ? vendors.filter((v) => normName(v.name) === want) : [];
    const transporterCode = hits.length === 1 ? hits[0].vendorCode : null;
    const transporterMatch = hits.length === 1 ? 'MATCHED' : hits.length > 1 ? 'AMBIGUOUS' : 'NOT_FOUND';

    return NextResponse.json({ fields: { ...fields, transporterCode }, transporterMatch });
  } catch (err) {
    console.error('[lrs/extract] failed', err);
    return NextResponse.json({ error: 'Could not read this LR. Try a clearer photo, or type the details.' }, { status: 500 });
  }
}
