-- Adds the "PDF font problem" flag to invoices. Safe to run more than once.
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "pdfFontWarning" BOOLEAN NOT NULL DEFAULT false;
