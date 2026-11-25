fix58 - Dhanam pull uses Dhanam's real endpoints (same as PO Follow-up app).
- POST /api/po/sync : GET /api/vendors (vendor master, linked to our vendors by name) and
  GET /api/po/open-lines (open PO lines). Open qty = qty - grpoQty - closedQty.
- Mark as local: no longer sends vendors to Dhanam (Dhanam accepts only vendors from its own master).
No database change. Uses DHANAM_API_BASE_URL and DHANAM_API_KEY (x-api-key, from fix57).
Vendor linking is by name for now. Ask Dhanam to add GSTIN (SAP OCRD.LicTradNum) to /api/vendors for exact matching.
Changed: src/app/api/po/sync/route.ts, src/app/api/vendors/[id]/local/route.ts. src/lib/dhanam.ts is the fix57 version (x-api-key).
