import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { validateForGrpo } from '@/lib/grpo-validate';
import { buildDraft } from '@/lib/grpo-draft';
import { getClientErp } from '@/lib/erp-config';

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
 * POST /api/invoices/:id/grpo — sends the draft GRPO to SAP through the ERP draft GRPO API
 * (POST /api/sap/grpo-drafts). Refuses unless the draft passes the gate, and refuses a second
 * push for the same invoice. The SAP DocEntry and DocNum are saved on the invoice.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });

  const invoice = await prisma.invoice.findUnique({
    where: { id: params.id },
    include: { vendor: true, lineItems: { orderBy: { lineNo: 'asc' } } },
  });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (session.role !== 'SUPER_ADMIN' && invoice.clientId !== session.clientId) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }
  if (invoice.status !== 'APPROVED' && invoice.status !== 'EXPORTED') {
    return NextResponse.json({ error: 'Approve the invoice before pushing it to SAP' }, { status: 409 });
  }
  if (invoice.grpoPushedAt) {
    return NextResponse.json(
      { error: `Already pushed to SAP as draft GRPO ${invoice.grpoDocNum ?? ''}. It is not sent again.` },
      { status: 409 },
    );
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
    total: l.total,
    description: l.description,
  })));
  if (!ok) {
    return NextResponse.json({ error: 'The draft is not ready', openPoints: issues }, { status: 409 });
  }

  const erp = await getClientErp(invoice.clientId);
  if (!erp) {
    return NextResponse.json({ error: 'The ERP connection is not set up (Settings › SAP data)' }, { status: 400 });
  }

  let res: Response;
  try {
    res = await fetch(`${erp.baseUrl}/api/sap/grpo-drafts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', accept: 'application/json', [erp.header]: erp.key },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: AbortSignal.timeout(60000),
    });
  } catch (e) {
    // The ERP may have created the draft even though we did not get an answer. Check SAP before retrying.
    return NextResponse.json(
      { error: 'Could not reach the ERP, or it did not answer. Check in SAP whether a draft was created before trying again.' },
      { status: 502 },
    );
  }

  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { data = null; }
  if (!res.ok || !data || data.docEntry === undefined) {
    return NextResponse.json(
      { error: `The ERP did not create the draft (HTTP ${res.status}). ${text.slice(0, 300)}` },
      { status: 502 },
    );
  }

  await prisma.invoice.update({
    where: { id: invoice.id },
    data: {
      grpoDocEntry: Number(data.docEntry),
      grpoDocNum: String(data.docNum ?? ''),
      grpoPushedAt: new Date(),
      exportedAt: invoice.exportedAt ?? new Date(),
    },
  });

  return NextResponse.json({
    docEntry: data.docEntry,
    docNum: data.docNum,
    mappingStatus: data.mappingStatus ?? null,
    mappings: data.mappings ?? [],
  });
}
