import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { canActOn } from '@/lib/invoice-access';
import { buildDraft } from '@/lib/grpo-draft';

/**
 * GET /api/invoices/:id/grpo-draft — the draft GRPO payload for one invoice, as a JSON file.
 * Read-only. Nothing is sent to the ERP.
 */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });

  const invoice = await prisma.invoice.findUnique({
    where: { id: params.id },
    include: { vendor: true, lineItems: { orderBy: { lineNo: 'asc' } } },
  });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (!canActOn(session, invoice)) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }

  const { payload, issues, ok } = buildDraft(invoice, invoice.lineItems.map((l) => ({
    lineNo: l.lineNo,
    vendorItemCode: l.vendorItemCode,
    matchedInternalCode: l.matchedInternalCode,
    matchStatus: l.matchStatus,
    qty: l.qty,
    rate: l.rate,
    discount: l.discount,
    gstRate: l.gstRate,
    taxable: l.taxable,
    cgst: l.cgst,
    sgst: l.sgst,
    igst: l.igst,
    total: l.total,
    description: l.description,
  })));

  // No JSON until every check passes (vendor code, vendor GSTIN, internal part number on every line, etc.).
  if (!ok) {
    return NextResponse.json(
      { error: 'Draft not ready. The JSON is not generated until the open points are fixed.', openPoints: issues },
      { status: 409 },
    );
  }
  const body = JSON.stringify({ status: 'ready to push', openPoints: [], draft: payload }, null, 2);
  const safeName = invoice.invoiceNumber.replace(/[^A-Za-z0-9._-]+/g, '_');
  return new Response(body, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="GRPO-draft-${safeName}.json"`,
      'Cache-Control': 'no-store',
    },
  });
}
