-- fix53: local-vendor PO matching. Run as ONE file: psql -f. Safe to re-run.
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "vendorType" TEXT NOT NULL DEFAULT 'STANDARD';
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "markedBy" TEXT;
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "markedAt" TIMESTAMP(3);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "erpSentAt" TIMESTAMP(3);
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "erpStatus" TEXT;
CREATE TABLE IF NOT EXISTS "PurchaseOrder" (
  "id" TEXT PRIMARY KEY,
  "clientId" TEXT NOT NULL REFERENCES "Client"("id"),
  "vendorCode" TEXT NOT NULL,
  "poNumber" TEXT NOT NULL,
  "poDate" TEXT,
  "erpLastModified" TEXT,
  "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("clientId", "poNumber")
);
CREATE TABLE IF NOT EXISTS "PurchaseOrderLine" (
  "id" TEXT PRIMARY KEY,
  "purchaseOrderId" TEXT NOT NULL REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE,
  "poLineNo" INTEGER NOT NULL,
  "itemDescription" TEXT,
  "uom" TEXT,
  "orderedQty" TEXT NOT NULL,
  "receivedQty" TEXT NOT NULL,
  "openQty" TEXT NOT NULL,
  "rate" TEXT NOT NULL,
  "erpLastModified" TEXT,
  UNIQUE ("purchaseOrderId", "poLineNo")
);
ALTER TABLE "LineItem" ADD COLUMN IF NOT EXISTS "poLineId" TEXT REFERENCES "PurchaseOrderLine"("id");
