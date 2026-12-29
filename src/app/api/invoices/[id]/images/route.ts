import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { canSeeInvoice } from '@/lib/invoice-access';

/** GET /api/invoices/:id/images — list of stored scan pages (ids only, no image data). */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const invoice = await prisma.invoice.findUnique({ where: { id: params.id }, select: { clientId: true, capturedById: true } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (!canSeeInvoice(session, invoice)) {
    return NextResponse.json({ error: 'Not authorized for this invoice' }, { status: 403 });
  }

  // pageNumber 0 is the original PDF file (when one was uploaded); the rest are page pictures.
  const pages = await prisma.invoicePage.findMany({
    where: { invoiceId: params.id, pageNumber: { gt: 0 } },
    select: { id: true, pageNumber: true },
    orderBy: { pageNumber: 'asc' },
  });
  const pdf = await prisma.invoicePage.findFirst({ where: { invoiceId: params.id, pageNumber: 0 }, select: { id: true } });
  return NextResponse.json({ pages, pdfId: pdf?.id ?? null }, { headers: { 'Cache-Control': 'no-store' } });
}
