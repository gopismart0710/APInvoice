// Pure date-math only — no Node/Prisma imports — so this is safe to import from both
// middleware.ts (Edge runtime) and ordinary Node route handlers.

export const TRIAL_DAYS = 7;
export const GRACE_DAYS = 15;
export const DAY_MS = 24 * 60 * 60 * 1000;

export type ClientStatusValue = 'TRIAL' | 'GRACE_PERIOD' | 'PENDING_PAYMENT' | 'ACTIVE' | 'SUSPENDED';
export type AccessLevel = 'FULL' | 'GRACE' | 'LOCKED';

interface LifecycleInput {
  status: ClientStatusValue | string;
  trialEndsAt: Date | string | null;
  graceEndsAt: Date | string | null;
  // SUPER_ADMIN bypass: when true the client always has FULL access, whatever the status.
  subscriptionOverride?: boolean | null;
}

function toDate(v: Date | string | null): Date | null {
  if (!v) return null;
  return v instanceof Date ? v : new Date(v);
}

/**
 * What the client can do right now, computed purely from timestamps — never relies on
 * a background job to flip Client.status on schedule. FULL = normal use. GRACE = can
 * view/export existing invoices but not upload new ones (trial lapsed, 15-day window).
 * LOCKED = everything bounces to /billing.
 */
export function computeAccessLevel(client: LifecycleInput, now: Date = new Date()): AccessLevel {
  if (client.subscriptionOverride) return 'FULL';
  if (client.status === 'ACTIVE') return 'FULL';

  if (client.status === 'TRIAL') {
    const trialEndsAt = toDate(client.trialEndsAt);
    if (!trialEndsAt || now < trialEndsAt) return 'FULL';
    // Trial has lapsed wall-clock-wise even if the DB row hasn't been flipped to
    // GRACE_PERIOD yet (that happens lazily, on next sync) — compute live either way.
    const graceEndsAt = toDate(client.graceEndsAt) ?? new Date(trialEndsAt.getTime() + GRACE_DAYS * DAY_MS);
    return now < graceEndsAt ? 'GRACE' : 'LOCKED';
  }

  if (client.status === 'GRACE_PERIOD') {
    const graceEndsAt = toDate(client.graceEndsAt);
    return graceEndsAt && now < graceEndsAt ? 'GRACE' : 'LOCKED';
  }

  // PENDING_PAYMENT, SUSPENDED
  return 'LOCKED';
}

/** The start of the window invoiceLimit usage is measured against. */
export function getUsagePeriodStart(client: {
  status: ClientStatusValue | string;
  createdAt: Date | string;
  currentPeriodEnd: Date | string | null;
}): Date | null {
  if (client.status === 'ACTIVE' && client.currentPeriodEnd) {
    return new Date(toDate(client.currentPeriodEnd)!.getTime() - 30 * DAY_MS);
  }
  if (client.status === 'TRIAL' || client.status === 'GRACE_PERIOD') {
    return toDate(client.createdAt);
  }
  return null;
}
