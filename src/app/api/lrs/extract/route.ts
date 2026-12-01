import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getClientErp } from '@/lib/erp-config';
import { dhanamFetch } from '@/lib/dhanam';
import { extractLr, normName } from '@/lib/lr-extraction';

const WRITE_ROLES = ['SUPER_ADMIN', 'CLIENT_ADMIN', 'CLIENT_STAFF'];

type Candidate = { vendorCode: string; vendorName: string };

/**
 * POST — read an LR photo/PDF. body: { base64, mimeType }. Nothing is saved; staff check then save.
 * The transporter is matched against the ERP (Dhanam) vendor master, the same list used for the T-code.
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session?.clientId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!WRITE_ROLES.includes(session.role)) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  if (!body.base64 || !body.mimeType) return NextResponse.json({ error: 'No file received.' }, { status: 400 });

  try {
    const fields = await extractLr(String(body.base64), String(body.mimeType));

    let transporterMatch: 'MATCHED' | 'AMBIGUOUS' | 'NOT_FOUND' | 'NO_ERP' | 'ERP_ERROR' = 'NOT_FOUND';
    let candidates: Candidate[] = [];

    const erp = await getClientErp(session.clientId);
    if (!erp) {
      transporterMatch = 'NO_ERP';
    } else {
      try {
        const res = await dhanamFetch(erp, '/api/po/vendors');
        if (!res.ok) throw new Error(`vendor master returned ${res.status}`);
        const json = await res.json();
        const list = (json.data ?? []) as Candidate[];
        const want = normName(fields.transporterName);
        if (want) {
          // Exact name first. Dhanam sometimes adds a place suffix (e.g. "NAME-CBE"), so
          // fall back to names that start with the same text.
          const exact = list.filter((v) => normName(v.vendorName) === want);
          candidates = exact.length > 0
            ? exact
            : list.filter((v) => normName(v.vendorName).startsWith(want));
        }
        transporterMatch = candidates.length === 1 ? 'MATCHED' : candidates.length > 1 ? 'AMBIGUOUS' : 'NOT_FOUND';
      } catch (err) {
        console.error('[lrs/extract] vendor master lookup failed', err);
        transporterMatch = 'ERP_ERROR';
      }
    }

    const transporterCode = transporterMatch === 'MATCHED' ? candidates[0].vendorCode : null;
    return NextResponse.json({
      fields: { ...fields, transporterCode },
      transporterMatch,
      candidates,
    });
  } catch (err) {
    console.error('[lrs/extract] failed', err);
    return NextResponse.json({ error: 'Could not read this LR. Try a clearer photo, or type the details.' }, { status: 500 });
  }
}
