/**
 * Keeps the copy of the ERP vendor list fresh. It syncs shortly after the app starts, then at most every
 * 4 hours, and only while the ERP is up (9:30 am to 9 pm IST). The check runs every 10 minutes.
 * Failures are logged, not thrown. "Sync vendors now" in Admin runs the same sync on demand.
 */
const SYNC_EVERY_MS = 4 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 10 * 60 * 1000;
const ERP_OPEN_FROM_MIN = 9 * 60 + 30; // 9:30 am IST
const ERP_OPEN_TO_MIN = 21 * 60; // 9 pm IST

export function startVendorSync() {
  let lastRunAt = 0;
  let running = false;

  // Minutes since midnight in IST.
  const istMinutes = () => {
    const d = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  };

  const runAll = async () => {
    const { prisma } = await import('@/lib/prisma');
    const { syncVendorCodes } = await import('@/lib/erp-vendors');
    const clients = await prisma.client.findMany({ select: { id: true, name: true } });
    for (const c of clients) {
      try {
        const r = await syncVendorCodes(c.id);
        console.log(`[vendor-sync] ${c.name}:`, JSON.stringify(r));
      } catch (err) {
        console.error(`[vendor-sync] ${c.name} failed:`, err instanceof Error ? err.message : err);
      }
    }
  };

  const tick = () => {
    const mins = istMinutes();
    const erpUp = mins >= ERP_OPEN_FROM_MIN && mins < ERP_OPEN_TO_MIN;
    if (!erpUp || running || Date.now() - lastRunAt < SYNC_EVERY_MS) return;
    running = true;
    lastRunAt = Date.now();
    runAll()
      .catch((err) => console.error('[vendor-sync] failed:', err))
      .finally(() => {
        running = false;
      });
  };

  setTimeout(tick, 60 * 1000); // shortly after start, if the ERP is up
  setInterval(tick, CHECK_EVERY_MS);
}
