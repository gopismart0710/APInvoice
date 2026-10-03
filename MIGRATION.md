# TInvoice — Railway → Own Server Migration Checklist

TInvoice already runs from the `Dockerfile` in this repo (Railway builds that exact
file — see `railway.json`). This checklist is everything that is **NOT in git** and
has to be carried over by hand when moving from Railway to your own Linux server.
Nothing here changes how the app behaves — it's a hosting move, not a code change.

Hand this file to whoever does the migration, along with repo access and Railway
dashboard access.

---

## 0. What's already done for you (this commit)

- `Dockerfile` — unchanged, already production-ready (multi-stage build, Next.js
  standalone output, `poppler-utils` installed for multi-page PDF handling).
- `.dockerignore` — added, so local junk (`node_modules`, `.next`, `.env`) never gets
  baked into the image.
- `docker-compose.yml` — added. Runs the app plus a Postgres container with a named
  volume (`tinvoice_pgdata`) for the database. This replaces Railway's managed
  Postgres plugin — everything else about the app is identical.
- This file.

The app itself is **stateless** — it never writes uploaded invoices to local disk.
Gemini receives the file as base64, extracts the data, and the only thing persisted is
the structured result in Postgres. The one filesystem touch in the code is a
short-lived temp directory used to turn a multi-page PDF into page images (via
`pdftoppm`), which is deleted again before the request finishes. **The Postgres
database is the only state that needs to survive the move** — there is no uploads
folder, no SQLite file, nothing else to copy.

---

## 1. The live database

This is the most important step — get this right before DNS even gets touched.

1. On the new server, bring up just Postgres first: `docker compose up -d postgres`
2. From Railway's Postgres service → **Connect** tab, get the current connection
   string (the external/TCP-proxy one, same as you've used all along for `prisma db
   push`).
3. Dump the live database:
   ```
   pg_dump "RAILWAY_CONNECTION_STRING_HERE" -F c -f tinvoice_backup.dump
   ```
4. Restore it into the new server's Postgres container:
   ```
   docker compose exec -T postgres pg_restore -U tinvoice -d tinvoice --clean --if-exists < tinvoice_backup.dump
   ```
   (adjust `-U`/`-d` if you changed `POSTGRES_USER`/`POSTGRES_DB` in your `.env`)
5. Sanity-check row counts match between old and new (`Client`, `User`, `Invoice` at
   minimum) before you cut traffic over.
6. **Do this dump/restore again, right before final cutover**, so you don't lose any
   invoices/signups/payments that happened on Railway between your test migration and
   go-live. Plan for a short maintenance window for this final sync.

**I can't see or copy this data myself** — I have no access to Railway's actual
database from this environment. This step has to be run by someone with the Railway
connection string in hand.

---

## 2. Environment variables — none of these are in git

Copy `.env.example` to `.env` on the new server and fill in **real values from
Railway's dashboard** (your TInvoice project → Variables tab) — not placeholders, not
newly-generated ones, except where noted below.

| Variable | Used for | Migration note |
|---|---|---|
| `GOOGLE_AI_API_KEY` | Gemini extraction (model `gemini-3.6-flash`) | Copy the exact value from Railway. Keep it separate from Kanaku's key. |
| `AUTH_SECRET` | Signs/verifies every login session JWT | **Must be the exact value from Railway.** If you generate a new one, every logged-in user is instantly signed out and every outstanding password-reset link breaks. There's an insecure hardcoded fallback in the code if this is ever unset — confirm Railway actually has a real value set (it should, but verify rather than assume). |
| `DATABASE_URL` | Postgres connection | On the new server this points at the `postgres` service in `docker-compose.yml`, not Railway — set via `POSTGRES_USER`/`POSTGRES_PASSWORD`/`POSTGRES_DB` in `.env`, don't paste Railway's connection string here. |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Subscription payments | Copy exact values from Railway. **Check whether these are `rzp_live_...` (production) or `rzp_test_...` (test mode) — I can't see the actual values from here, so confirm this yourself before going live**, otherwise real customers could be charged into a test account or vice versa. |
| `RESEND_API_KEY` | Password-reset emails | Copy from Railway. |
| `RESEND_FROM` | Sender address (`no-reply@mail.trustline.solutions` by default) | No change needed — this is DNS-based (SPF/DKIM on `mail.trustline.solutions`), not tied to Railway's IP, so it keeps working after the move as long as Trustline's own DNS is untouched. |
| `APP_BASE_URL` | Used to build password-reset links correctly | **Update this to the new server's public URL/domain** once DNS is repointed (step 4). If left pointing at the old Railway URL, reset emails will link back to Railway. |
| `TRUSTLINE_SSO_SECRET` | Signs the one-click sign-in pass from Trustline Admin Hub (`/sso/trustline`) | Must be 32+ characters and **match the Admin Hub's own value exactly**. Copy from Railway. If missing, SSO sign-in is rejected (normal email/password login still works). |
| `TRUSTLINE_SSO_ADMINS` | Optional comma-separated allowlist of hub emails | Copy from Railway if set there; leave empty if it isn't. |
| `TRUSTLINE_SSO_ADMIN_EMAIL` | Which TInvoice SUPER_ADMIN the SSO pass signs in as | Copy from Railway if set there; leave empty if it isn't. |
| `PORT` | App listen port | Defaults to 3000 in both Railway and `docker-compose.yml` — no change needed. |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` / `SEED_STAFF_EMAIL` / `SEED_STAFF_PASSWORD` | One-off `prisma/seed-admin.js` script only | Not used by the running app — only needed if you ever re-run that script. Optional. |

**I cannot see any of Railway's actual variable values from this sandbox** — someone
with dashboard access has to copy these over by hand. Treat every value above as
unverified until someone confirms it against Railway's dashboard.

---

## 3. Certs / keys / anything else not in git

- No TLS certs are needed by the app itself — Railway terminates HTTPS for you.
  **On the new server you need your own reverse proxy (nginx or Caddy) in front of
  this container, handling TLS** — this repo doesn't include one. Caddy is the
  simplest option (automatic Let's Encrypt certs with a 4-line Caddyfile pointing at
  `localhost:3000`).
- No other credential files, service-account JSONs, or certs were found referenced
  anywhere in the codebase (checked every `process.env.*` usage — the table above is
  the complete list).

---

## 4. Things that need repointing after cutover

- **DNS**: whatever domain currently points at Railway (A/CNAME record) needs to be
  repointed at the new server's IP. Until this happens, visitors still hit Railway.
- **`APP_BASE_URL`**: update to the new domain (see table above) so password-reset
  links are correct.
- **Razorpay**: no webhook is currently configured in Razorpay's dashboard for this
  app (verification happens client-side via the Checkout callback, not a server
  webhook) — so there's nothing to repoint there. If you ever add a webhook later, its
  URL would need to point at the new domain.
- **Resend**: nothing to repoint — sending is tied to your domain's DNS records, not
  to Railway.
- **Trustline Admin Hub SSO**: the hub (admin.trustline.solutions) links into TInvoice
  at `/sso/trustline`. Check how the hub builds that link — if it hardcodes TInvoice's
  Railway URL, update it to the new domain after cutover, or the "open TInvoice" button
  keeps sending admins to Railway.
- **TSupport (the shared ticketing widget)**: the floating support widget embedded in
  TInvoice loads its script from `https://support-trust.up.railway.app/widget.js` —
  that's a *separate* Trustline product, still on Railway, and this migration doesn't
  touch it. TInvoice will keep working fine either way, but if you migrate TSupport
  off Railway too at some point, update `WIDGET_SRC` in
  `src/components/SupportWidget.tsx` to match.
- **Google Gemini / Razorpay / Resend outbound access**: confirm the new server's
  firewall allows outbound HTTPS to these APIs — Railway's network had no such
  restrictions; a locked-down on-prem server might.

---

## 5. Suggested cutover order

1. Stand up the new server, `docker compose up -d` there with `.env` filled in from
   the table above, pointing `DATABASE_URL` at the compose Postgres (empty at this
   point).
2. Do a first `pg_dump`/`pg_restore` (step 1 above) as a dry run — confirm the app
   boots, you can log in, and data looks right, all while Railway is still live and
   serving real traffic.
3. Pick a short maintenance window. Put up a "back in a few minutes" notice if you
   have one.
4. Do the **final** `pg_dump`/`pg_restore` so nothing created since the dry run is lost.
5. Repoint DNS to the new server.
6. Update `APP_BASE_URL` to the new domain, restart the app container.
7. Test: login, a fresh signup, a Razorpay payment (test mode first if unsure which
   mode the keys are in), a password reset email, invoice upload/extraction, Excel
   export.
8. Keep the Railway deployment around (don't delete it) for a few days as a fallback
   in case something surfaces post-cutover.

---

## 5b. Getting the image onto the new server (private Docker Hub repo)

The built image lives in a **private** Docker Hub repo, `gopismart0710/tinvoice`.
Gobinath builds and pushes it from his own machine; the developer only pulls it.

1. Gobinath adds the developer to the repo (Docker Hub → repo → Collaborators), or
   creates an access token for the server.
2. On the new server: `docker login -u <username>` (use an access token as the password).
3. `docker compose pull app` then `docker compose up -d`.

Alternatively the developer can skip Docker Hub: clone the repo and run
`docker compose up -d --build`, which builds from the same Dockerfile.

---

## 6. Flagged — please verify these yourself

- **I could not test-build the Docker image.** This sandbox has the `docker` CLI but
  no daemon running (`docker info` fails to reach the socket), so `docker compose
  config` was used to validate the compose file's syntax (it parses and resolves
  correctly), but neither the Dockerfile nor the compose file has been through an
  actual `docker compose build` / `up` here. Have the developer do a real build on
  the new server before trusting this in production.
- **I cannot see Railway's actual environment variable values** — everything in the
  table in section 2 is a list of *which* variables exist and what they do, not their
  values. Someone with Railway dashboard access must copy the real values over.
- **Razorpay live vs. test mode** — flagged above, confirm before go-live.
- **`AUTH_SECRET`'s current value** — confirm Railway actually has a real secret set
  here (not relying on the insecure code-level fallback) before copying it over.
