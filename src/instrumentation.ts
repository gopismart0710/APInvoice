/**
 * Runs the ERP vendor sync once a day at about 10:30 am IST, when the ERP is up (9:30 am to 9 pm).
 * Checks every 30 minutes and runs once per IST day. Failures are logged, not thrown.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  let lastRunDay = '';
  const istNow = () => {
    const d = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours() };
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

  setInterval(() => {
    const { day, hour } = istNow();
    if (hour === 10 && day !== lastRunDay) {
      lastRunDay = day;
      runAll().catch((err) => console.error('[vendor-sync] failed:', err));
    }
  }, 30 * 60 * 1000);
}
