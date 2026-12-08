-- Adds the Exported date to invoices. Safe to run more than once.
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "exportedAt" TIMESTAMP(3);
