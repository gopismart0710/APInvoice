import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/**
 * POST /api/invoices/known-files  { clientId?, hashes }  → { known }
 * Which of these file fingerprints (SHA-256 of the file's bytes) are already saved for this client.
 * Read-only. Lets a re-upload skip files that were already read, without reading them again.
 */
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { clientId?: string; hashes?: unknown };
  const clientId = session.role !== 'SUPER_ADMIN' ? session.clientId : body.clientId;
  if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });

  const hashes = Array.isArray(body.hashes)
    ? body.hashes.filter((h): h is string => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h))
    : [];
  if (hashes.length === 0) return NextResponse.json({ known: [] });

  const rows = await prisma.invoice.findMany({
    where: { clientId, sourceFileSha256: { in: hashes } },
    select: { sourceFileSha256: true },
  });
  const known = [...new Set(rows.map((r) => r.sourceFileSha256).filter((h): h is string => !!h))];
  return NextResponse.json({ known }, { headers: { 'Cache-Control': 'no-store' } });
}
