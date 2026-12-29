import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { canSeeInvoice } from '@/lib/invoice-access';

/**
 * POST /api/invoices/:id/fingerprint  { sha256 }
 * Records the fingerprint of the file this invoice was read from, so a later re-upload of the same
 * file is recognised and skipped. Only the client's own invoices can be set, and only when the invoice
 * has no fingerprint yet (the first file it came from is kept).
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { sha256?: unknown };
  const sha256 = typeof body.sha256 === 'string' && /^[a-f0-9]{64}$/.test(body.sha256) ? body.sha256 : null;
  if (!sha256) return NextResponse.json({ error: 'sha256 is required' }, { status: 400 });

  const invoice = await prisma.invoice.findUnique({ where: { id: params.id }, select: { id: true, clientId: true, capturedById: true } });
  if (!invoice) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!canSeeInvoice(session, invoice)) {
    return NextResponse.json({ error: 'Not authorized for this invoice' }, { status: 403 });
  }

  await prisma.invoice.updateMany({ where: { id: invoice.id, sourceFileSha256: null }, data: { sourceFileSha256: sha256 } });
  return NextResponse.json({ ok: true });
}
