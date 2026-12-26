import { prisma } from '@/lib/prisma';
import { buildDraft } from '@/lib/grpo-draft';
import { getClientErp } from '@/lib/erp-config';

/**
 * Sends the draft GRPO for one invoice to SAP through the ERP draft GRPO API
 * (POST /api/sap/grpo-drafts). Used by the Draft GRPO button and by the automatic push.
 * Refuses unless the invoice is approved, the draft passes the gate, and no draft was pushed before.
 * The SAP DocEntry and DocNum are saved on the invoice.
 */
export async function pushDraftGrpo(invoiceId: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: { vendor: true, lineItems: { orderBy: { lineNo: 'asc' } } },
  });
  if (!invoice) return { status: 404, body: { error: 'Invoice not found' } };
  if (invoice.status !== 'APPROVED' && invoice.status !== 'EXPORTED') {
    return { status: 409, body: { error: 'Approve the invoice before pushing it to SAP' } };
  }
  if (invoice.grpoPushedAt) {
    return {
      status: 409,
      body: { error: `Already pushed to SAP as draft GRPO ${invoice.grpoDocNum ?? ''}. It is not sent again.` },
    };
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
  if (!ok) {
    return { status: 409, body: { error: 'The draft is not ready', openPoints: issues } };
  }

  const erp = await getClientErp(invoice.clientId);
  if (!erp) {
    return { status: 400, body: { error: 'The ERP connection is not set up (Settings › SAP data)' } };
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
  } catch {
    // The ERP may have created the draft even though we did not get an answer. Check SAP before retrying.
    return {
      status: 502,
      body: { error: 'Could not reach the ERP, or it did not answer. Check in SAP whether a draft was created before trying again.' },
    };
  }

  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { data = null; }
  if (!res.ok || !data || data.docEntry === undefined) {
    return {
      status: 502,
      body: { error: `The ERP did not create the draft (HTTP ${res.status}). ${text.slice(0, 300)}` },
    };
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

  return {
    status: 200,
    body: {
      docEntry: data.docEntry,
      docNum: data.docNum,
      mappingStatus: data.mappingStatus ?? null,
      mappings: data.mappings ?? [],
    },
  };
}
