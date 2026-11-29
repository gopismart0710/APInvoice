/**
 * LR (lorry receipt) freight allocation rules. Pure logic, no database or ERP calls.
 *
 * Money is handled in integer paise to avoid floating-point drift.
 *
 * Rules agreed with Gobinath (2026-11-29):
 *  - An LR stays open until its full amount is allocated. No partial payment of an LR.
 *  - One LR can cover many invoices; one invoice can carry several LRs.
 *  - Allocations are entered by staff as free-text amounts (no automatic split yet).
 *  - An allocation can never push an LR above its amount.
 *  - Rejected allocations do not count toward the balance.
 *  - Only APPROVED allocations are pushed to the ERP.
 */

export type LrStatus = 'PAID' | 'TO_PAY';
export type AllocationStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface Lr {
  id: string;
  lrNumber: string;
  transporter: string;
  transporterCode: string | null; // T-code from vendor master, null if not matched
  amountPaise: number;
  status: LrStatus;
  boxes: number;
}

export interface Allocation {
  id: string;
  lrId: string;
  invoiceId: string;
  amountPaise: number;
  status: AllocationStatus;
  enteredBy: string;
  approvedBy?: string | null;
}

/** Parses a staff-entered amount such as "1,000", "1000.5" or "₹ 250.75" to paise. Returns null if invalid. */
export function parseAmountToPaise(raw: string): number | null {
  const cleaned = String(raw ?? '').replace(/[,₹\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [rupees, paise = ''] = cleaned.split('.');
  return Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
}

export function formatPaise(p: number): string {
  return (p / 100).toFixed(2);
}

const counts = (a: Allocation) => a.status !== 'REJECTED';

/** Sum of allocations that count toward the LR (pending + approved). */
export function allocatedPaise(lrId: string, allocations: Allocation[]): number {
  return allocations
    .filter((a) => a.lrId === lrId && counts(a))
    .reduce((s, a) => s + a.amountPaise, 0);
}

export function balancePaise(lr: Lr, allocations: Allocation[]): number {
  return lr.amountPaise - allocatedPaise(lr.id, allocations);
}

export function isFullyAllocated(lr: Lr, allocations: Allocation[]): boolean {
  return balancePaise(lr, allocations) === 0;
}

/** LRs still open in the GRPO list. Fully allocated LRs drop out. */
export function openLrs(lrs: Lr[], allocations: Allocation[]): Lr[] {
  return lrs.filter((lr) => !isFullyAllocated(lr, allocations));
}

export type ValidationResult = { ok: true } | { ok: false; reason: string };

/** Checks a new allocation before it is saved. */
export function validateAllocation(
  lr: Lr,
  allocations: Allocation[],
  candidate: { invoiceId: string; amountPaise: number },
): ValidationResult {
  if (!Number.isInteger(candidate.amountPaise) || candidate.amountPaise <= 0) {
    return { ok: false, reason: 'Amount must be more than zero.' };
  }
  const balance = balancePaise(lr, allocations);
  if (candidate.amountPaise > balance) {
    return { ok: false, reason: `Amount ${formatPaise(candidate.amountPaise)} is more than the balance ${formatPaise(balance)} on LR ${lr.lrNumber}.` };
  }
  const duplicate = allocations.some(
    (a) => a.lrId === lr.id && a.invoiceId === candidate.invoiceId && counts(a),
  );
  if (duplicate) {
    return { ok: false, reason: 'This invoice is already allocated on this LR. Edit the existing line instead.' };
  }
  return { ok: true };
}

/** Allocations ready to push to the ERP. */
export function pushable(allocations: Allocation[]): Allocation[] {
  return allocations.filter((a) => a.status === 'APPROVED');
}

export interface LrReportRow {
  lrNumber: string;
  transporter: string;
  status: LrStatus;
  boxes: number;
  lrAmount: string;
  allocated: string;
  balance: string;
  invoices: string[];
  fullyAllocated: boolean;
}

/** One row per LR for the LR register report. */
export function lrReport(lrs: Lr[], allocations: Allocation[]): LrReportRow[] {
  return lrs.map((lr) => {
    const mine = allocations.filter((a) => a.lrId === lr.id && counts(a));
    const balance = lr.amountPaise - mine.reduce((s, a) => s + a.amountPaise, 0);
    return {
      lrNumber: lr.lrNumber,
      transporter: lr.transporter,
      status: lr.status,
      boxes: lr.boxes,
      lrAmount: formatPaise(lr.amountPaise),
      allocated: formatPaise(lr.amountPaise - balance),
      balance: formatPaise(balance),
      invoices: mine.map((a) => a.invoiceId),
      fullyAllocated: balance === 0,
    };
  });
}
