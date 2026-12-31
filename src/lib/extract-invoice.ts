import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { reconcileInvoice } from '@/lib/digit-reconcile';
import { prisma } from '@/lib/prisma';
import { extractMultiPageInvoice, newUsageCollector, engineLabel, PROVIDER, type MergedInvoice } from '@/lib/extraction';
import { matchedVendorRules, vendorRulesFromRows } from '@/lib/vendor-rules';
import { logExtractionUsage } from '@/lib/usage-log';
import { pdfToPageImagesWithReport, singleImagePage } from '@/lib/pdf';
import { firstCopyPageCount, pdfPageTexts } from '@/lib/pdf-text';
import { parseNemaWorkbook } from '@/lib/nema-excel';
import { parseSouthWorkbook } from '@/lib/south-excel';
import { isChargeLine } from '@/lib/charge-line';
import { autoPushGrpo } from '@/lib/auto-grpo';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
import { effectivePartNoRule } from '@/lib/partNo';
import { matchLineItems, resolveVendor, crossCheckBuyerGstin } from '@/lib/itemMatch';
import { groupPagesIntoInvoices } from '@/lib/split';
import type { SessionPayload } from '@/lib/auth';
import { computeAccessLevel, getUsagePeriodStart, isOverrideActive } from '@/lib/subscription';
import { syncClientLifecycle } from '@/lib/subscription-server';

/**
 * POST /api/extract
 * body: { clientId, base64Data (no data: prefix), mimeType, ownGstin? }
 *
 * Runs the full inward pipeline: PDF → page images → per-page Gemini extraction →
 * merge across pages → item-master matching → GSTIN cross-check → persist Invoice.
 * Approval gating (Q7/Q8) happens after this — see /api/approve.
 *
 * A PDF that holds several invoices is split first (see lib/split.ts). Each invoice then goes
 * through the same pipeline and is saved separately. Single-invoice uploads are unchanged.
 */

type Saved = { invoice: unknown; requiresApproval: boolean };
type ProcessResult = { response: NextResponse } | Saved;

/** The extraction pipeline for one request. Used by /api/extract and by the background upload worker. */
export async function extractForSession(session: SessionPayload, body: any): Promise<NextResponse> {
  // CLIENT_STAFF can only ever upload against their own client, regardless of what the
  // request body claims.
  const clientId = session.role !== 'SUPER_ADMIN' ? session.clientId : body.clientId;
  const { ownGstin, fileName, confirmDuplicate } = body;
  // `files`: multiple images making up ONE multi-page invoice (e.g. 3 separate photos).
  // Falls back to the older single-file shape (base64Data/mimeType) for backward compat.
  const files: { base64: string; mimeType: string }[] =
    body.files ?? (body.base64Data ? [{ base64: body.base64Data, mimeType: body.mimeType }] : []);

  if (!clientId || files.length === 0) {
    return NextResponse.json({ error: 'clientId and at least one file are required' }, { status: 400 });
  }
  if (files.some((f) => !f.base64 || !f.mimeType)) {
    return NextResponse.json({ error: 'Each file needs base64 and mimeType' }, { status: 400 });
  }
  const pdfCount = files.filter((f) => f.mimeType === 'application/pdf').length;
  if ((pdfCount > 0 || files.some((f) => f.mimeType === XLSX_MIME)) && files.length > 1) {
    return NextResponse.json(
      { error: 'A PDF or Excel file already contains its own pages — upload it alone, not alongside other files' },
      { status: 400 },
    );
  }

  let client = await prisma.client.findUnique({ where: { id: clientId } });
  if (!client) return NextResponse.json({ error: 'Unknown clientId' }, { status: 404 });
  // Client notes are switched off: vendor rules and the client's reading prompt cover this instead.
  const notesHint = '';
  // The client's own reading prompt (blank = built-in) and vendor rules (blank list = built-in defaults).
  const customPrompt = client.extractionPrompt?.trim() || undefined;
  const vendorRules = vendorRulesFromRows(await prisma.vendorRule.findMany({ where: { clientId } }));

  // Subscription gate — live check (not the JWT snapshot) since this is the action that
  // actually costs money (Gemini call). SUPER_ADMIN (Trustline staff, no client of its
  // own) bypasses this; a tenant's own session cannot.
  if (session.role !== 'SUPER_ADMIN') {
    client = await syncClientLifecycle(client);
    const access = computeAccessLevel(client);
    if (access !== 'FULL') {
      const message =
        access === 'GRACE'
          ? client.status === 'ACTIVE'
            ? 'Your subscription period has ended. You can still view and export existing invoices — visit /billing to renew before uploading new ones.'
            : "Your free trial has ended. You're in a 15-day read-only grace period — you can still view and export existing invoices, but visit /billing to subscribe before uploading new ones."
          : 'Your subscription is not active. Visit /billing to activate or renew.';
      return NextResponse.json({ error: message }, { status: 402 });
    }
    const periodStart = getUsagePeriodStart(client);
    if (!isOverrideActive(client) && client.invoiceLimit != null && periodStart) {
      const allowed = client.invoiceLimit + (client.topUpInvoices ?? 0);
      const usedThisPeriod = await prisma.invoice.count({ where: { clientId, createdAt: { gte: periodStart } } });
      if (usedThisPeriod >= allowed) {
        return NextResponse.json(
          { error: `You've used all ${allowed} invoices for this period. Buy a top-up or upgrade your pack on the Billing page, or wait for renewal.` },
          { status: 402 },
        );
      }
    }
  }

  const MAX_SIZE = 40 * 1024 * 1024;
  const totalSize = files.reduce((sum, f) => sum + Buffer.byteLength(f.base64, 'base64'), 0);
  if (totalSize > MAX_SIZE) {
    return NextResponse.json({ error: 'File(s) too large (max 40MB total)' }, { status: 413 });
  }

  /**
   * Runs the full pipeline for one invoice's pages and saves it. Returns the saved invoice, or
   * a response to send back instead (duplicate prompt, or an invoice that was already exported).
   */
  const processPages = async (
    pageImages: { base64: string; mimeType: string }[],
    pdfBase64?: string,
    fontProblem = false,
    preExtracted?: MergedInvoice,
    hint?: string,
  ): Promise<ProcessResult> => {
    // If we've seen this vendor before via GSTIN, pass its learned layout hints (Q4)
    // — we don't know the vendor's GSTIN until after extraction, so do a cheap first
    // pass with no hint, then re-run only if a known vendor is found AND has hints
    // saved. For the MVP we keep it simple: extract first, look up vendor after.
    const usage = newUsageCollector();
    let merged: MergedInvoice;
    if (preExtracted) {
      // Read directly from a spreadsheet (no AI call), so there is nothing to log for usage.
      merged = preExtracted;
    } else {
      try {
        merged = await extractMultiPageInvoice(pageImages, hint, usage, false, customPrompt, vendorRules, body.onProgress);
      } catch (e) {
        await logExtractionUsage({ clientId, kind: 'EXTRACT', pages: pageImages.length, usage, ok: false, errorNote: String(e) });
        throw e;
      }
      await logExtractionUsage({ clientId, kind: 'EXTRACT', pages: pageImages.length, usage, ok: true });
    }

    // Fallback: if the page picture gave neither an invoice number nor a total (e.g. the PDF's
    // fonts are broken so the picture is blank), send the PDF file itself to Gemini. Invoices
    // that already read correctly never reach this step.
    const positiveTotal = (v: unknown) => Number(String(v ?? '').replace(/,/g, '')) > 0;
    const unreadable = !merged.invoiceNumber?.trim() || !positiveTotal(merged.totalAmount);
    // Step 1 of the fallback: read the PDF's own text layer (no picture involved).
    if (unreadable && pdfBase64 && !preExtracted) {
      const allPageTexts = await pdfPageTexts(Buffer.from(pdfBase64, 'base64'));
      const pageTexts = allPageTexts ? allPageTexts.slice(0, firstCopyPageCount(allPageTexts)) : null;
      if (pageTexts && pageTexts.length > 0) {
        const textUsage = newUsageCollector();
        try {
          const textPages = pageTexts.map((t) => ({ base64: Buffer.from(t).toString('base64'), mimeType: 'text/plain' }));
          const fromText = await extractMultiPageInvoice(textPages, hint, textUsage, true, customPrompt, vendorRules);
          usage.engines.push(...textUsage.engines);
          await logExtractionUsage({ clientId, kind: 'EXTRACT', pages: textPages.length, usage: textUsage, ok: true, errorNote: 'PDF text layer' });
          if (fromText.invoiceNumber?.trim() && positiveTotal(fromText.totalAmount)) merged = fromText;
        } catch (e) {
          await logExtractionUsage({ clientId, kind: 'EXTRACT', pages: pageTexts.length, usage: textUsage, ok: false, errorNote: `PDF text layer: ${String(e)}` });
        }
      }
    }
    const stillUnreadable = !merged.invoiceNumber?.trim() || !positiveTotal(merged.totalAmount);
    if (stillUnreadable && pdfBase64 && !preExtracted) {
      const fbUsage = newUsageCollector();
      try {
        const retry = await extractMultiPageInvoice([{ base64: pdfBase64, mimeType: 'application/pdf' }], hint, fbUsage, true, customPrompt, vendorRules);
        usage.engines.push(...fbUsage.engines);
        await logExtractionUsage({ clientId, kind: 'EXTRACT', pages: pageImages.length, usage: fbUsage, ok: true, errorNote: 'Gemini PDF fallback' });
        console.log('[extract] Gemini PDF fallback result:', JSON.stringify({
          header: { invoiceNumber: retry.invoiceNumber, totalAmount: retry.totalAmount, taxableAmount: retry.taxableAmount, invoiceLevelDiscount: retry.invoiceLevelDiscount, cgst: retry.cgst, sgst: retry.sgst, igst: retry.igst },
          lineCount: retry.lineItems?.length ?? 0,
          lines: (retry.lineItems ?? []).slice(0, 4).map((l) => ({ code: l.vendorItemCode, qty: l.qty, rate: l.rate, mrp: l.mrp, taxable: l.taxable, discount: l.discount, gstRate: l.gstRate, total: l.total })),
        }));
        if (retry.invoiceNumber?.trim() && positiveTotal(retry.totalAmount)) merged = retry;
      } catch (e) {
        await logExtractionUsage({ clientId, kind: 'EXTRACT', pages: pageImages.length, usage: fbUsage, ok: false, errorNote: `Gemini PDF fallback: ${String(e)}` });
      }
    }

    const vendor = await resolveVendor(clientId, merged.vendorGstin, merged.vendorName);
    const ownForCheck = ownGstin || client!.gstin || '';
    const gstinMatch = ownForCheck ? crossCheckBuyerGstin(merged.buyerGstin, ownForCheck) : null;

    // A batch matches its items as a last step (see matchInvoiceItems), so reading is not held up here
    const matchedLineItems = body.deferItemMatch
      ? []
      : await matchLineItems(
          clientId,
          merged.lineItems.map((li) => ({ vendorItemCode: li.vendorItemCode, description: li.description })),
          effectivePartNoRule(vendor),
        );

    const invoiceNumber = merged.invoiceNumber || `UNREAD-INVOICE-NO-${Date.now()}`;

    // Guard: don't let a re-upload silently clobber an invoice that's already been
    // exported (to ERP/Excel) — that data may already be in the client's books.
    const existing = await prisma.invoice.findUnique({
      where: { clientId_invoiceNumber: { clientId, invoiceNumber } },
    });
    if (existing?.status === 'EXPORTED') {
      return {
        response: NextResponse.json(
          { error: `Invoice ${invoiceNumber} was already exported and can't be re-processed. Reject/reset it first if this was a mistake.` },
          { status: 409 },
        ),
      };
    }

    // Duplicate-scan guard: staff sometimes scan the same physical invoice twice by
    // accident. Rather than silently overwriting (or hard-blocking a genuine re-scan,
    // e.g. correcting a bad first attempt), warn and let them confirm before replacing
    // whatever's already on file.
    if (existing && !confirmDuplicate) {
      // Name the login that saved it, so the user knows who to ask (duplicates are checked across all logins).
      const savedBy = existing.capturedById
        ? await prisma.user.findUnique({ where: { id: existing.capturedById }, select: { name: true } })
        : null;
      return {
        response: NextResponse.json({
          duplicate: true,
          existing: {
            id: existing.id,
            invoiceNumber: existing.invoiceNumber,
            status: existing.status,
            totalAmount: existing.totalAmount,
            createdAt: existing.createdAt,
            savedBy: savedBy?.name ?? null,
          },
        }),
      };
    }

    // Cross-check totals. A 6/8 correction is applied only when exactly one correction ties the totals.
    const reconcile = reconcileInvoice({
      taxableAmount: merged.taxableAmount ?? '',
      cgst: merged.cgst ?? '',
      sgst: merged.sgst ?? '',
      igst: merged.igst ?? '',
      totalAmount: merged.totalAmount ?? '',
      lineItems: merged.lineItems.map((li) => ({ total: li.total ?? '', discount: li.discount ?? '' })),
    });
    if (reconcile.status === 'corrected') {
      merged.taxableAmount = reconcile.invoice.taxableAmount;
      merged.cgst = reconcile.invoice.cgst;
      merged.sgst = reconcile.invoice.sgst;
      merged.igst = reconcile.invoice.igst;
      merged.totalAmount = reconcile.invoice.totalAmount;
      merged.lineItems.forEach((li, i) => {
        li.total = reconcile.invoice.lineItems[i]?.total ?? li.total;
        li.discount = reconcile.invoice.lineItems[i]?.discount ?? li.discount;
      });
    }
    const reconcileNotes = reconcile.status === 'ok' ? null : ({
      status: reconcile.status,
      corrections: reconcile.corrections,
      notes: reconcile.notes,
    } as unknown as Prisma.InputJsonValue);

    const sharedFields = {
      vendorId: vendor?.id,
      sourceFileName: fileName || null,
      invoiceDate: merged.invoiceDate,
      poNumber: merged.poNumber,
      vendorGstin: merged.vendorGstin,
      buyerGstin: merged.buyerGstin,
      buyerGstinMatched: gstinMatch,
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
      reconcileNotes: reconcileNotes ?? Prisma.DbNull,
      rawResponse: merged.rawResponse ? (merged.rawResponse as Prisma.InputJsonValue) : Prisma.DbNull,
      pdfFontWarning: fontProblem,
      extractedBy: engineLabel(usage.engines),
      extractedAt: new Date(),
      status: client!.requiresApproval ? ('PENDING_REVIEW' as const) : ('APPROVED' as const),
    };
    fillLineTax(merged.lineItems, merged);
    const lineItemRows = merged.lineItems.map((li, idx) => ({
      pageNumber: li.pageNumber,
      lineNo: idx + 1,
      vendorItemCode: li.vendorItemCode,
      matchedInternalCode: matchedLineItems[idx]?.internalCode,
      matched: matchedLineItems[idx]?.matched ?? false,
      matchStatus: matchedLineItems[idx]?.matchStatus,
      matchReason: matchedLineItems[idx]?.matchReason ?? null,
      matchOptions: (matchedLineItems[idx]?.matchOptions ?? undefined) as any,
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

    // Read and checked (not a duplicate): tell a batch screen the numbers at once, before the save.
    if (typeof body.onRead === 'function') {
      try {
        body.onRead({ invoiceNumber, lineCount: merged.lineItems.length, totalAmount: merged.totalAmount ?? '' });
      } catch (e) {
        console.error('[extract] onRead failed', e); // never fail the upload over the preview
      }
    }
    // A re-upload of the same invoice number (e.g. pages uploaded one at a time by
    // mistake, or a corrected re-scan) fully REPLACES the header and line items —
    // never silently keeps stale data from an earlier partial upload.
    const invoice = await prisma.invoice.upsert({
      where: { clientId_invoiceNumber: { clientId, invoiceNumber } },
      update: { ...sharedFields, lineItems: { deleteMany: {}, create: lineItemRows } },
      create: { clientId, invoiceNumber, ...sharedFields, capturedById: session?.userId ?? null, lineItems: { create: lineItemRows } },
      include: { lineItems: true, vendor: true },
    });
    // A batch shows the invoice in its list as soon as it is saved (page images follow below)
    if (typeof body.onSaved === 'function') {
      try {
        await body.onSaved(invoice.id);
      } catch (e) {
        console.error('[extract] onSaved failed', e); // never fail the upload over the list update
      }
    }
    // In a batch, auto-push waits until the items are matched (matchInvoiceItems pushes it then)
    if (invoice.status === 'APPROVED' && !body.deferItemMatch) void autoPushGrpo(invoice.id);

    // Keep the scanned page image(s) so staff can compare against the original until the
    // invoice is exported (they're deleted on export). Replaces any from an earlier upload.
    try {
      await prisma.invoicePage.deleteMany({ where: { invoiceId: invoice.id } });
      if (pageImages.length > 0) await prisma.invoicePage.createMany({
        data: pageImages.map((img, i) => ({
          invoiceId: invoice.id,
          pageNumber: i + 1,
          mimeType: img.mimeType,
          data: Buffer.from(img.base64, 'base64'),
        })),
      });
      // The original PDF file, kept beside the pictures so staff can open it when a picture is blank.
      // Only for a single PDF upload (pdfBase64 is passed only on that path).
      if (pdfBase64) {
        await prisma.invoicePage.create({
          data: { invoiceId: invoice.id, pageNumber: 0, mimeType: 'application/pdf', data: Buffer.from(pdfBase64, 'base64') },
        });
      }
    } catch (e) {
      console.error('[extract] could not store page images', e); // never fail the upload over this
    }

    return { invoice, requiresApproval: client!.requiresApproval };
  };

  // Excel invoices (one sheet per invoice) are read directly, with no AI call.
  if (files.length === 1 && files[0].mimeType === XLSX_MIME) {
    let parsed: MergedInvoice[] | null = null;
    try {
      const xlsxBuffer = Buffer.from(files[0].base64, 'base64');
      parsed = (await parseNemaWorkbook(xlsxBuffer)) ?? (await parseSouthWorkbook(xlsxBuffer));
    } catch (e) {
      console.error('[extract] excel read failed', e);
    }
    if (!parsed) {
      return NextResponse.json(
        { error: 'This Excel layout is not recognised. Save the invoice as a PDF and upload that instead.' },
        { status: 400 },
      );
    }
    const saved: unknown[] = [];
    const skipped: { pages: string; reason: string }[] = [];
    let requiresApproval = client.requiresApproval;
    for (const inv of parsed) {
      try {
        const result = await processPages([], undefined, false, inv);
        if ('response' in result) {
          const data = await result.response.json();
          skipped.push({
            pages: `sheet ${inv.invoiceNumber}`,
            reason: data.duplicate
              ? `invoice ${data.existing?.invoiceNumber} is already on file and was not replaced`
              : (data.error ?? 'not saved'),
          });
        } else {
          saved.push(result.invoice);
          requiresApproval = result.requiresApproval;
        }
      } catch (e) {
        console.error('[extract] excel invoice failed', e);
        skipped.push({ pages: `sheet ${inv.invoiceNumber}`, reason: 'save failed' });
      }
    }
    if (saved.length === 0) {
      return NextResponse.json({ error: 'No invoice in this Excel file could be saved', skipped }, { status: 409 });
    }
    return NextResponse.json({ invoice: saved[0], invoices: saved, requiresApproval, split: true, skipped });
  }

  try {
    let fontProblem = false;
    let ruleHint: string | undefined;
    let pageImages: { base64: string; mimeType: string }[];
    if (pdfCount === 1) {
      const pdfBuf = Buffer.from(files[0].base64, 'base64');
      const rendered = await pdfToPageImagesWithReport(pdfBuf);
      pageImages = rendered.images;
      fontProblem = rendered.fontProblem;
      // A PDF may print the invoice as ORIGINAL, DUPLICATE, TRIPLICATE... copies. Read only the first.
      const copyTexts = await pdfPageTexts(pdfBuf);
      // Vendor rules whose GSTIN is printed in this PDF apply to it: their layout hints, and first copy only.
      const matched = copyTexts ? matchedVendorRules(vendorRules, copyTexts) : [];
      ruleHint = matched.map((r) => r.hint).filter(Boolean).join('\n\n') || undefined;
      if (copyTexts) {
        // Read only the ORIGINAL copy of a PDF that prints ORIGINAL, DUPLICATE, TRIPLICATE... copies.
        // Applied to every PDF: firstCopyPageCount cuts only when the later copy repeats the first.
        const n = firstCopyPageCount(copyTexts);
        if (n < pageImages.length) {
          console.log(`[extract] vendor rule: ${pageImages.length} pages in several copies; reading the first ${n}`);
          pageImages = pageImages.slice(0, n);
        }
      }
    } else {
      pageImages = files.flatMap((f) => singleImagePage(f.base64, f.mimeType));
    }

    // A single PDF may hold several invoices. Group its pages first (Anthropic provider only;
    // SPLIT_INVOICES=off turns the step off). Otherwise the whole PDF is one invoice, as before.
    let groups: number[][] = [pageImages.map((_, i) => i)];
    if (pdfCount === 1 && pageImages.length > 1 && PROVIDER === 'anthropic' && process.env.SPLIT_INVOICES !== 'off') {
      const splitUsage = newUsageCollector();
      try {
        groups = await groupPagesIntoInvoices(pageImages, splitUsage);
      } finally {
        await logExtractionUsage({ clientId, kind: 'EXTRACT', pages: pageImages.length, usage: splitUsage, ok: true, errorNote: 'page grouping' });
      }
    }

    // One invoice: same response as before.
    if (groups.length <= 1) {
      const result = await processPages(pageImages, pdfCount === 1 ? files[0].base64 : undefined, fontProblem, undefined, [ruleHint, notesHint].filter(Boolean).join('\n\n') || undefined);
      if ('response' in result) return result.response;
      return NextResponse.json({ invoice: result.invoice, requiresApproval: result.requiresApproval });
    }

    // Several invoices in one PDF: save each one. A failed or duplicate invoice is reported
    // back and the others still save.
    const saved: unknown[] = [];
    const skipped: { pages: string; reason: string }[] = [];
    let requiresApproval = client.requiresApproval;
    for (const group of groups) {
      const label = group.length === 1 ? `page ${group[0] + 1}` : `pages ${group[0] + 1}–${group[group.length - 1] + 1}`;
      try {
        const result = await processPages(group.map((i) => pageImages[i]), undefined, fontProblem, undefined, [ruleHint, notesHint].filter(Boolean).join('\n\n') || undefined);
        if ('response' in result) {
          const data = await result.response.json();
          skipped.push({
            pages: label,
            reason: data.duplicate
              ? `invoice ${data.existing?.invoiceNumber} is already on file and was not replaced`
              : (data.error ?? 'not saved'),
          });
        } else {
          saved.push(result.invoice);
          requiresApproval = result.requiresApproval;
        }
      } catch (e) {
        console.error('[extract] split invoice failed', e);
        skipped.push({ pages: label, reason: 'extraction failed' });
      }
    }

    if (saved.length === 0) {
      return NextResponse.json({ error: 'No invoice in this PDF could be saved', skipped }, { status: 409 });
    }
    return NextResponse.json({ invoice: saved[0], invoices: saved, requiresApproval, split: true, skipped });
  } catch (err) {
    console.error('[extract]', err);
    return NextResponse.json({ error: 'Extraction failed', detail: String(err) }, { status: 500 });
  }
}

/**
 * Item mapping for an invoice that is already saved: matches each line to the item list and stores
 * the result on the line. A batch runs this as its last step. Auto-push (if on) follows it.
 */
export async function matchInvoiceItems(invoiceId: string): Promise<void> {
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: { vendor: true, lineItems: { orderBy: { lineNo: 'asc' } } },
  });
  if (!invoice) return;
  const matched = await matchLineItems(
    invoice.clientId,
    invoice.lineItems.map((li) => ({ vendorItemCode: li.vendorItemCode ?? '', description: li.description ?? undefined })),
    effectivePartNoRule(invoice.vendor),
  );
  await prisma.$transaction(
    invoice.lineItems.map((li, idx) =>
      prisma.lineItem.update({
        where: { id: li.id },
        data: {
          matchedInternalCode: matched[idx]?.internalCode,
          matched: matched[idx]?.matched ?? false,
          matchStatus: matched[idx]?.matchStatus,
          matchReason: matched[idx]?.matchReason ?? null,
          matchOptions: (matched[idx]?.matchOptions ?? undefined) as any,
        },
      }),
    ),
  );
  if (invoice.status === 'APPROVED') void autoPushGrpo(invoice.id);
}

/**
 * When the reading gives a GST rate and taxable amount per line but no tax amounts, work the tax out
 * from them: CGST and SGST halves for a within-state invoice (header has CGST), IGST for an inter-state one.
 * Lines that already have tax are left alone. A line with no total gets its taxable amount.
 */
function fillLineTax(
  lines: { taxable?: string | null; gstRate?: string | null; cgst?: string | null; sgst?: string | null; igst?: string | null; total?: string | null }[],
  header: { cgst?: string | null; sgst?: string | null; igst?: string | null },
) {
  const headerCgst = parseFloat(header.cgst || '0') || 0;
  const headerIgst = parseFloat(header.igst || '0') || 0;
  if (headerCgst === 0 && headerIgst === 0) return;
  for (const li of lines) {
    const existing = (parseFloat(li.cgst || '0') || 0) + (parseFloat(li.sgst || '0') || 0) + (parseFloat(li.igst || '0') || 0);
    const taxable = parseFloat(li.taxable || '') || 0;
    const rate = parseFloat(li.gstRate || '') || 0;
    if (existing === 0 && taxable > 0 && rate > 0) {
      const tax = Math.round(taxable * rate) / 100; // taxable x rate / 100, rounded to paise
      if (headerIgst > 0 && headerCgst === 0) {
        li.igst = tax.toFixed(2);
        li.cgst = '0';
        li.sgst = '0';
      } else {
        const half = Math.round(tax * 50) / 100; // half of the tax, rounded to paise
        li.cgst = half.toFixed(2);
        li.sgst = half.toFixed(2);
        li.igst = '0';
      }
    }
    if (!li.total && taxable > 0) li.total = taxable.toFixed(2);
  }
}
