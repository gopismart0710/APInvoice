/**
 * Starts the daily ERP vendor sync. The scheduler lives in instrumentation-node.ts and is loaded
 * only on the Node.js runtime, because the ERP code uses Node-only modules.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startVendorSync } = await import('./instrumentation-node');
    startVendorSync();
  }
}
