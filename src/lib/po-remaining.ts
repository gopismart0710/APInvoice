import { prisma } from '@/lib/prisma';
import { num } from '@/lib/dhanam';

/**
 * Quantity still open on a PO line = Dhanam's openQty minus what other live invoices
 * already matched to that line. `excludeLineItemId` leaves out the line being matched now.
 */
export async function remainingOnPoLine(poLineId: string, excludeLineItemId?: string) {
  const poLine = await prisma.purchaseOrderLine.findUnique({
    where: { id: poLineId },
    include: { purchaseOrder: true },
  });
  if (!poLine) return null;
  const used = await prisma.lineItem.findMany({
    where: {
      poLineId,
      id: excludeLineItemId ? { not: excludeLineItemId } : undefined,
      invoice: { status: { not: 'REJECTED' } },
    },
    select: { qty: true },
  });
  const usedQty = used.reduce((sum, l) => sum + num(l.qty), 0);
  return { poLine, remaining: num(poLine.openQty) - usedQty };
}
