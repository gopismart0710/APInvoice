import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { canActOn } from '@/lib/invoice-access';
import { Prisma } from '@prisma/client';
import { extractMultiPageInvoice, newUsageCollector, engineLabel } from '@/lib/extraction';
import { vendorRulesFromRows } from '@/lib/vendor-rules';
import { isChargeLine } from '@/lib/charge-line';
import { autoPushGrpo } from '@/lib/auto-grpo';
import { logExtractionUsage } from '@/lib/usage-log';
import { effectivePartNoRule } from '@/lib/partNo';
import { matchLineItems, resolveVendor, crossCheckBuyerGstin } from '@/lib/itemMatch';
import { computeAccessLevel, getUsagePeriodStart, isOverrideActive } from '@/lib/subscription';
import { syncClientLifecycle } from '@/lib/subscription-server';

/**
 * POST /api/invoices/:id/reextract
 * Re-runs extraction on the stored scan image(s) of an invoice that has not been
 * exported yet, and replaces its fields and line items with the fresh result. The
 * invoice goes back to review (or Approved, if the client doesn't require approval).
 * Subject to the same subscription / invoice-limit gate as a new upload.
 */
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const invoice = await prisma.invoice.findUnique({ where: { id: params.id } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (!canActOn(session, invoice)) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }
  if (invoice.status === 'EXPORTED') {
    return NextResponse.json({ error: 'Exported invoices can’t be re-extracted.' }, { status: 409 });
  }

  let client = await prisma.client.findUnique({ where: { id: invoice.clientId } });
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
  // Client notes are switched off: vendor rules and the client's reading prompt cover this instead.
  const notesHint = '';

  if (session.role !== 'SUPER_ADMIN') {
    client = await syncClientLifecycle(client);
    if (computeAccessLevel(client) !== 'FULL') {
      return NextResponse.json({ error: 'Your subscription is not active. Visit /billing to activate or renew.' }, { status: 402 });
    }
    const periodStart = getUsagePeriodStart(client);
    if (!isOverrideActive(client) && client.invoiceLimit != null && periodStart) {
      const used = await prisma.invoice.count({ where: { clientId: client.id, createdAt: { gte: periodStart } } });
      const allowed = client.invoiceLimit + (client.topUpInvoices ?? 0);
      if (used > allowed) {
        return NextResponse.json({ error: `You've used all ${allowed} invoices for this period. Buy a top-up or upgrade your pack on the Billing page.` }, { status: 402 });
      }
    }
  }

  const customPrompt = client.extractionPrompt?.trim() || undefined;
  const vendorRules = vendorRulesFromRows(await prisma.vendorRule.findMany({ where: { clientId: client.id } }));
  const pages = await prisma.invoicePage.findMany({ where: { invoiceId: invoice.id, pageNumber: { gt: 0 } }, orderBy: { pageNumber: 'asc' } });
  if (pages.length === 0) {
    return NextResponse.json(
      { error: 'The original scan was not saved for this invoice (it was uploaded before this feature). Please upload it again.' },
      { status: 409 },
    );
  }

  try {
    const usage = newUsageCollector();
    let merged: Awaited<ReturnType<typeof extractMultiPageInvoice>>;
    try {
      merged = await extractMultiPageInvoice(
        pages.map((p: { data: Uint8Array; mimeType: string }) => ({ base64: Buffer.from(p.data).toString('base64'), mimeType: p.mimeType })),
        notesHint || undefined,
        usage,
        false,
        customPrompt,
        vendorRules,
      );
    } catch (e) {
      await logExtractionUsage({ clientId: invoice.clientId, invoiceId: invoice.id, kind: 'REEXTRACT', pages: pages.length, usage, ok: false, errorNote: String(e) });
      throw e;
    }
    await logExtractionUsage({ clientId: invoice.clientId, invoiceId: invoice.id, kind: 'REEXTRACT', pages: pages.length, usage, ok: true });

    const vendor = await resolveVendor(invoice.clientId, merged.vendorGstin, merged.vendorName);
    const matched = await matchLineItems(
      invoice.clientId,
      merged.lineItems.map((li) => ({ vendorItemCode: li.vendorItemCode, description: li.description })),
      effectivePartNoRule(vendor),
    );

    // Keep the invoice number unless the new read gives a different, unused one.
    let invoiceNumber = invoice.invoiceNumber;
    if (merged.invoiceNumber && merged.invoiceNumber !== invoice.invoiceNumber) {
      const clash = await prisma.invoice.findUnique({
        where: { clientId_invoiceNumber: { clientId: invoice.clientId, invoiceNumber: merged.invoiceNumber } },
      });
      if (!clash) invoiceNumber = merged.invoiceNumber;
    }

    const lineItemRows = merged.lineItems.map((li, idx) => ({
      pageNumber: li.pageNumber,
      lineNo: idx + 1,
      vendorItemCode: li.vendorItemCode,
      matchedInternalCode: matched[idx]?.internalCode,
      matched: matched[idx]?.matched ?? false,
      matchStatus: matched[idx]?.matchStatus,
      matchReason: matched[idx]?.matchReason ?? null,
      matchOptions: (matched[idx]?.matchOptions ?? undefined) as any,
      description: li.description,
      hsn: li.hsn,
      qty: li.qty,
      rate: li.rate,
      mrp: li.mrp,
      taxable: li.taxable,
      discount: li.discount,
      gstRate: li.gstRate,
      cgst: li.cgst,
      sgst: li.sgst,
      igst: li.igst,
      total: li.total,
      isCharge: isChargeLine({ ...li, isCharge: li.isCharge }),
    }));

    const updated = await prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        extractedBy: engineLabel(usage.engines),
        extractedAt: new Date(),
        rawResponse: merged.rawResponse ? (merged.rawResponse as Prisma.InputJsonValue) : Prisma.DbNull,
        invoiceNumber,
        vendorId: vendor?.id ?? null,
        invoiceDate: merged.invoiceDate,
        poNumber: merged.poNumber,
        vendorGstin: merged.vendorGstin,
        buyerGstin: merged.buyerGstin,
        buyerGstinMatched: client.gstin ? crossCheckBuyerGstin(merged.buyerGstin, client.gstin) : null,
        billToAddress: merged.billToAddress,
        shipToAddress: merged.shipToAddress,
        irn: merged.irn || null,
        ewayBillNo: merged.ewayBillNo || null,
        shipFromZip: merged.shipFromZip || null,
        taxableAmount: merged.taxableAmount,
        cgst: merged.cgst,
        sgst: merged.sgst,
        igst: merged.igst,
        invoiceLevelDiscount: merged.invoiceLevelDiscount,
        gstAmount: [merged.cgst, merged.sgst, merged.igst]
          .map((v) => parseFloat(v || '0') || 0)
          .reduce((a, b) => a + b, 0)
          .toFixed(2),
        totalAmount: merged.totalAmount,
        pageCount: merged.pageCount,
        status: client.requiresApproval ? 'PENDING_REVIEW' : 'APPROVED',
        approvedBy: null,
        approvedAt: null,
        lineItems: { deleteMany: {}, create: lineItemRows },
      },
      include: { lineItems: true, vendor: true },
    });

    if (updated.status === 'APPROVED') void autoPushGrpo(updated.id);
    return NextResponse.json({ invoice: updated });
  } catch (err) {
    console.error('[reextract]', err);
    return NextResponse.json({ error: 'Re-extraction failed', detail: String(err) }, { status: 500 });
  }
}
