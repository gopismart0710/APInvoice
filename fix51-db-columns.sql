-- fix51: columns for scanner role. Safe to re-run.
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "capturedById" TEXT;
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "extraScanners" INTEGER NOT NULL DEFAULT 0;
