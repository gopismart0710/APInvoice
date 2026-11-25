fix54 - local-vendor PO matching: backend (fix53) + matching screen. Supersedes fix53.
1. Take a database backup on the server first.
2. Run fix53-db.sql on the server (psql -f), once.
3. Settings DHANAM_API_BASE_URL and DHANAM_API_KEY must already be in env/tinvoice.env.
4. Unzip this over the project, commit, push, then rebuild the tinvoice container.
Changed/new files: prisma/schema.prisma, fix53-db.sql, src/app/page.tsx,
src/lib/dhanam.ts, src/lib/po-remaining.ts, src/app/api/export/route.ts,
src/app/api/vendors/[id]/local/route.ts, src/app/api/po/sync/route.ts,
src/app/api/invoices/[id]/lines/[lineId]/po-options/route.ts,
src/app/api/invoices/[id]/lines/[lineId]/po-match/route.ts
