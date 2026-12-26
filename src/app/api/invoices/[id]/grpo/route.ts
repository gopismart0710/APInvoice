import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { validateForGrpo } from '@/lib/grpo-validate';
import { pushDraftGrpo } from '@/lib/grpo-push';

/**
 * GET /api/invoices/:id/grpo — checks whether the invoice is complete enough to push as a draft GRPO.
 * Read-only. Nothing is sent to the ERP.
 */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });

  const invoice = await prisma.invoice.findUnique({ where: { id: params.id }, include: { vendor: true } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (session.role !== 'SUPER_ADMIN' && invoice.clientId !== session.clientId) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }

  const lines = await prisma.lineItem.findMany({ where: { invoiceId: params.id }, orderBy: { lineNo: 'asc' } });
  const check = validateForGrpo(
    {
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.invoiceDate,
      vendorCode: invoice.vendor?.vendorCode ?? null,
      vendorGstin: invoice.vendorGstin ?? null,
      invoiceLevelDiscount: invoice.invoiceLevelDiscount,
      totalAmount: invoice.totalAmount,
      cgst: invoice.cgst,
      sgst: invoice.sgst,
      igst: invoice.igst,
    },
    lines.map((l) => ({
      lineNo: l.lineNo,
      vendorItemCode: l.vendorItemCode,
      matchedInternalCode: l.matchedInternalCode,
      matchStatus: l.matchStatus,
      qty: l.qty,
      rate: l.rate,
      discount: l.discount,
      gstRate: l.gstRate,
      total: l.total,
    })),
  );
  return NextResponse.json({ ...check, pushReady: false, pushNote: 'ERP draft GRPO API spec not received yet. Nothing is sent.' }, { headers: { 'Cache-Control': 'no-store' } });
}

/**
 * POST /api/invoices/:id/grpo — sends the draft GRPO to SAP (the Draft GRPO button).
 * The push itself is in lib/grpo-push.ts, shared with the automatic push.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });

  const invoice = await prisma.invoice.findUnique({ where: { id: params.id }, select: { clientId: true } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (session.role !== 'SUPER_ADMIN' && invoice.clientId !== session.clientId) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }

  const result = await pushDraftGrpo(params.id);
  return NextResponse.json(result.body, { status: result.status });
}
