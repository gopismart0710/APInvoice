/**
 * Starts the daily ERP vendor sync. The scheduler lives in instrumentation-node.ts and is loaded
 * only on the Node.js runtime, because the ERP code uses Node-only modules.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startVendorSync } = await import('./instrumentation-node');
    startVendorSync();
    // A batch upload that was still being read when the app stopped carries on from where it left off
    const { runUploadJobs } = await import('./lib/upload-jobs');
    void runUploadJobs();
  }
}
