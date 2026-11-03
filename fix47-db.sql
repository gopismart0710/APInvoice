-- fix47: store each line's item-match status, reason and candidate options.
-- Additive only: adds three nullable columns to "LineItem". No data is changed or removed.
ALTER TABLE "LineItem" ADD COLUMN IF NOT EXISTS "matchStatus" TEXT;
ALTER TABLE "LineItem" ADD COLUMN IF NOT EXISTS "matchReason" TEXT;
ALTER TABLE "LineItem" ADD COLUMN IF NOT EXISTS "matchOptions" JSONB;
