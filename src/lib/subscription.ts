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
  // SUPER_ADMIN bypass: when true the client has FULL access, whatever the status,
  // until overrideEndsAt (if set).
  subscriptionOverride?: boolean | null;
  overrideEndsAt?: Date | string | null;
  // End of the current paid / complimentary period. An ACTIVE client past this date is
  // read-only (GRACE) until they pay. Missing (e.g. the login cookie) = no check.
  currentPeriodEnd?: Date | string | null;
}

/** Complimentary access is on, and its end date (if any) hasn't passed. */
export function isOverrideActive(
  client: { subscriptionOverride?: boolean | null; overrideEndsAt?: Date | string | null },
  now: Date = new Date(),
): boolean {
  if (!client.subscriptionOverride) return false;
  const end = toDate(client.overrideEndsAt ?? null);
  return !end || now < end;
}

/** Days until a date (0 once it has passed). */
export function daysUntil(v: Date | string | null | undefined, now: Date = new Date()): number {
  const d = toDate(v ?? null);
  if (!d) return 0;
  return Math.max(0, Math.ceil((d.getTime() - now.getTime()) / DAY_MS));
}

/**
 * Where a newly paid period starts. Paying early (while the current paid or complimentary
 * period is still running) starts the new period when the current one ends, so no days
 * are lost; otherwise it starts now.
 */
export function nextPeriodStart(
  client: { status: string; currentPeriodEnd?: Date | string | null },
  now: Date = new Date(),
): Date {
  const end = toDate(client.currentPeriodEnd ?? null);
  return client.status === 'ACTIVE' && end && end > now ? end : now;
}

/** Show the payment reminder this many days before the period ends. */
export const REMINDER_DAYS = 15;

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
  if (isOverrideActive(client, now)) return 'FULL';
  if (client.status === 'ACTIVE') {
    const end = toDate(client.currentPeriodEnd ?? null);
    // Period over and not yet renewed: read-only until they pay.
    return !end || now < end ? 'FULL' : 'GRACE';
  }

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
  currentPeriodStart?: Date | string | null;
}): Date | null {
  if (client.status === 'ACTIVE' && client.currentPeriodStart) {
    const start = toDate(client.currentPeriodStart)!;
    // Renewed early: the new period hasn't begun yet, so keep counting the one running now.
    if (start.getTime() > Date.now()) return new Date(start.getTime() - 30 * DAY_MS);
    return start;
  }
  if (client.status === 'ACTIVE' && client.currentPeriodEnd) {
    return new Date(toDate(client.currentPeriodEnd)!.getTime() - 30 * DAY_MS);
  }
  if (client.status === 'TRIAL' || client.status === 'GRACE_PERIOD') {
    return toDate(client.createdAt);
  }
  return null;
}
