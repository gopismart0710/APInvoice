import { prisma } from '@/lib/prisma';
import { GRACE_DAYS, DAY_MS, computeAccessLevel } from '@/lib/subscription';

type ClientLifecycleRow = {
  id: string;
  status: string;
  trialEndsAt: Date | null;
  graceEndsAt: Date | null;
};

/**
 * Lazily corrects Client.status when wall-clock time has moved past trialEndsAt /
 * graceEndsAt but nothing has written that to the row yet (there's no cron here —
 * this runs opportunistically wherever a client row is loaded for a gating decision
 * or for /admin's display). Returns the row with status/graceEndsAt as they should be
 * right now, persisting the correction when one was needed.
 */
export async function syncClientLifecycle<T extends ClientLifecycleRow>(client: T): Promise<T> {
  if (client.status === 'TRIAL' && client.trialEndsAt && new Date() >= client.trialEndsAt) {
    const graceEndsAt = client.graceEndsAt ?? new Date(client.trialEndsAt.getTime() + GRACE_DAYS * DAY_MS);
    const access = computeAccessLevel({ status: 'TRIAL', trialEndsAt: client.trialEndsAt, graceEndsAt });
    const newStatus = access === 'LOCKED' ? 'PENDING_PAYMENT' : 'GRACE_PERIOD';
    await prisma.client.update({ where: { id: client.id }, data: { status: newStatus, graceEndsAt } });
    return { ...client, status: newStatus, graceEndsAt };
  }

  if (client.status === 'GRACE_PERIOD' && client.graceEndsAt && new Date() >= client.graceEndsAt) {
    await prisma.client.update({ where: { id: client.id }, data: { status: 'PENDING_PAYMENT' } });
    return { ...client, status: 'PENDING_PAYMENT' };
  }

  return client;
}
