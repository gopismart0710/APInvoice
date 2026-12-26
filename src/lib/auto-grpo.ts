import { prisma } from '@/lib/prisma';
import { invoiceWarnings } from '@/lib/gst-checks';
import { isChargeLine } from '@/lib/charge-line';
import { pushDraftGrpo } from '@/lib/grpo-push';

/** True between 9:30 am and 9 pm India time, when the ERP answers. */
function erpOpenNow(): boolean {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const hour = Number(parts.find((p) => p.type === 'hour')?.value);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value);
  const minutes = hour * 60 + minute;
  return minutes >= 9 * 60 + 30 && minutes < 21 * 60;
}

/**
 * Pushes the draft GRPO to SAP by itself when the invoice is clean:
 * the client has the switch on, the invoice is approved and not yet pushed, the vendor has an ERP code,
 * there is no warning at all (the ⚠ badge), and every item line is an exact internal-code match
 * (charge lines are left out of that check). Otherwise nothing happens and a person can push it by hand.
 * Never throws: a failure is logged and the invoice stays approved.
 */
export async function autoPushGrpo(invoiceId: string): Promise<void> {
  try {
    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { vendor: true, lineItems: { orderBy: { lineNo: 'asc' } } },
    });
    if (!invoice || invoice.status !== 'APPROVED' || invoice.grpoPushedAt) return;

    const client = await prisma.client.findUnique({
      where: { id: invoice.clientId },
      select: { autoPushGrpo: true, gstin: true },
    });
    if (!client?.autoPushGrpo) return;
    if (!invoice.vendor?.vendorCode) return;

    if (invoice.pdfFontWarning) return;
    const checkable = {
      ...invoice,
      lineItems: invoice.lineItems.map((li) => ({
        ...li,
        taxable: li.taxable ?? '0',
        total: li.total ?? '0',
        gstRate: li.gstRate ?? '0',
        cgst: li.cgst ?? '0',
        sgst: li.sgst ?? '0',
        igst: li.igst ?? '0',
      })),
    };
    if (invoiceWarnings(checkable, client.gstin).length > 0) return;

    const items = invoice.lineItems.filter((li) => !isChargeLine(li));
    if (items.length === 0) return;
    if (items.some((li) => li.matchStatus !== 'EXACT' || !li.matchedInternalCode)) return;

    if (!erpOpenNow()) {
      console.log(`[auto-grpo] ${invoice.invoiceNumber}: ERP is closed now; left for a manual push`);
      return;
    }

    const result = await pushDraftGrpo(invoice.id);
    console.log(`[auto-grpo] ${invoice.invoiceNumber}: HTTP ${result.status}`);
  } catch (err) {
    console.error('[auto-grpo] failed', err);
  }
}
