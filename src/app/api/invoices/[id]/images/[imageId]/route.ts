import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/** GET /api/invoices/:id/images/:imageId — the stored scan page itself. */
export async function GET(_req: NextRequest, { params }: { params: { id: string; imageId: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const page = await prisma.invoicePage.findUnique({
    where: { id: params.imageId },
    include: { invoice: { select: { id: true, clientId: true } } },
  });
  if (!page || page.invoice.id !== params.id) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (session.role !== 'SUPER_ADMIN' && page.invoice.clientId !== session.clientId) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }

  return new NextResponse(new Uint8Array(page.data), {
    headers: { 'Content-Type': page.mimeType, 'Cache-Control': 'private, no-store' },
  });
}
