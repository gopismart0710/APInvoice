# TInvoice

AP invoice extraction tool (Trustline) — Gemini-powered multi-page invoice parsing, item-master code mapping, per-client Excel export, config-gated approval workflow.

## Local setup

```
npm install
npx prisma generate
npx prisma db push   # needs DATABASE_URL pointing at a Postgres instance
npm run dev
```

Set `GOOGLE_AI_API_KEY` and `DATABASE_URL` in `.env` (see `.env.example`) — use a
Gemini key SEPARATE from Kanaku's for independent usage tracking/revocation.

`pdftoppm` (poppler-utils) must be installed on the host for multi-page PDF invoices
(already handled in the Dockerfile; for local dev: `apt install poppler-utils` /
`brew install poppler`).

## Deploy — Railway (testing)

1. New Railway project → deploy from this repo (Dockerfile build).
2. Add the Postgres plugin — Railway auto-injects `DATABASE_URL`.
3. Set `GOOGLE_AI_API_KEY` in Railway's variables.
4. Railway gives a public HTTPS URL for the pilot client to test against.

## Deploy — on-prem (production)

Same Dockerfile. On the Linux server: `docker compose up -d` behind an nginx/Caddy
reverse proxy for HTTPS. Point `DATABASE_URL` at a self-hosted Postgres (migrate data
from Railway with `pg_dump` / `pg_restore` when cutting over).

## API endpoints (MVP)

- `POST /api/extract` — upload an invoice (base64 PDF/image), runs the full pipeline
- `POST /api/approve` — approve/reject a PENDING_REVIEW invoice, with optional line-item corrections
- `GET /api/export?invoiceId=...` — download the invoice as Excel (filename = invoice number)
- `POST/GET /api/vendors` — vendor master bulk upsert / list (dedup on GSTIN)
- `POST/GET /api/items` — item master bulk upsert / list (exact-match key)

## Not yet built

- Upload/review UI (currently API-only)
- ERP push connector (SAP first — pending confirmation of which integration surface the client's SAP supports)
- Per-vendor layout-template learning loop (schema field `Vendor.layoutTemplate` exists, not yet populated/used)
- Central GCP usage relay for the on-prem deployment model
