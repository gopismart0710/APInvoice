import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { extractMultiPageInvoice } from '@/lib/extraction';
import { pdfToPageImages, singleImagePage } from '@/lib/pdf';
import { matchLineItems, resolveVendor, crossCheckBuyerGstin } from '@/lib/itemMatch';

/**
 * POST /api/extract
 * body: { clientId, base64Data (no data: prefix), mimeType, ownGstin? }
 *
 * Runs the full inward pipeline: PDF → page images → per-page Gemini extraction →
 * merge across pages → item-master matching → GSTIN cross-check → persist Invoice.
 * Approval gating (Q7/Q8) happens after this — see /api/approve.
 */
export async function POST(req: NextRequest) {
  const { clientId, base64Data, mimeType, ownGstin, fileName } = await req.json();

  if (!clientId || !base64Data || !mimeType) {
    return NextResponse.json({ error: 'clientId, base64Data and mimeType are required' }, { status: 400 });
  }

  const client = await prisma.client.findUnique({ where: { id: clientId } });
  if (!client) return NextResponse.json({ error: 'Unknown clientId' }, { status: 404 });

  const buffer = Buffer.from(base64Data, 'base64');
  const MAX_SIZE = 40 * 1024 * 1024;
  if (buffer.length > MAX_SIZE) {
    return NextResponse.json({ error: 'File too large (max 40MB)' }, { status: 413 });
  }

  try {
    const pageImages =
      mimeType === 'application/pdf'
        ? await pdfToPageImages(buffer)
        : singleImagePage(base64Data, mimeType);

    // If we've seen this vendor before via GSTIN, pass its learned layout hints (Q4)
    // — we don't know the vendor's GSTIN until after extraction, so do a cheap first
    // pass with no hint, then re-run only if a known vendor is found AND has hints
    // saved. For the MVP we keep it simple: extract first, look up vendor after.
    const merged = await extractMultiPageInvoice(pageImages);

    const vendor = await resolveVendor(clientId, merged.vendorGstin, merged.vendorName);
    const gstinMatch = ownGstin ? crossCheckBuyerGstin(merged.buyerGstin, ownGstin) : null;

    const matchedLineItems = await matchLineItems(
      clientId,
      merged.lineItems.map((li) => ({ vendorItemCode: li.vendorItemCode })),
    );

    const invoice = await prisma.invoice.upsert({
      where: { clientId_invoiceNumber: { clientId, invoiceNumber: merged.invoiceNumber || `UNREAD-INVOICE-NO-${Date.now()}` } },
      update: { sourceFileName: fileName || undefined },
      create: {
        clientId,
        vendorId: vendor?.id,
        invoiceNumber: merged.invoiceNumber || `UNREAD-INVOICE-NO-${Date.now()}`,
        sourceFileName: fileName || null,
        invoiceDate: merged.invoiceDate,
        poNumber: merged.poNumber,
        vendorGstin: merged.vendorGstin,
        buyerGstin: merged.buyerGstin,
        buyerGstinMatched: gstinMatch,
        taxableAmount: merged.taxableAmount,
        cgst: merged.cgst,
        sgst: merged.sgst,
        igst: merged.igst,
        gstAmount: [merged.cgst, merged.sgst, merged.igst]
          .map((v) => parseFloat(v || '0') || 0)
          .reduce((a, b) => a + b, 0)
          .toFixed(2),
        totalAmount: merged.totalAmount,
        pageCount: merged.pageCount,
        status: client.requiresApproval ? 'PENDING_REVIEW' : 'APPROVED',
        lineItems: {
          create: merged.lineItems.map((li, idx) => ({
            pageNumber: li.pageNumber,
            vendorItemCode: li.vendorItemCode,
            matchedInternalCode: matchedLineItems[idx]?.internalCode,
            matched: matchedLineItems[idx]?.matched ?? false,
            description: li.description,
            hsn: li.hsn,
            qty: li.qty,
            rate: li.rate,
            taxable: li.taxable,
            discount: li.discount,
            gstRate: li.gstRate,
            cgst: li.cgst,
            sgst: li.sgst,
            igst: li.igst,
            total: li.total,
          })),
        },
      },
      include: { lineItems: true },
    });

    return NextResponse.json({ invoice, requiresApproval: client.requiresApproval });
  } catch (err) {
    console.error('[extract]', err);
    return NextResponse.json({ error: 'Extraction failed', detail: String(err) }, { status: 500 });
  }
}
