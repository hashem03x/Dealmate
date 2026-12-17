# Deployment

DealMate is a modular monolith. One codebase runs in three roles, selected with `WORKER_ROLE`:

| Role | What it runs | Scale |
|---|---|---|
| `api` | HTTP API + Socket.IO | horizontally, behind a load balancer |
| `worker` | background jobs (reservation expiry, lifecycle, open-group revalidation, integration health) | 1+ (jobs take cluster-wide leases) |
| `all` | both | single-process deployments and local development |

Shared state lives in MongoDB only — no Redis is required:

| Concern | Mechanism |
|---|---|
| Rate limiting | MongoDB fixed-window store (`middleware/mongoRateLimitStore.js`), shared by all instances |
| Realtime fan-out | `@socket.io/mongo-adapter` over a capped collection + change streams |
| Job de-duplication | MongoDB leases (`jobs/jobLock.js`) + per-entity atomic transitions |
| Shopify token refresh | MongoDB lease per store (refresh tokens rotate) |
| Uploads | S3-compatible object storage (`utils/storage.js`); temporary local-disk mode, see below |

## Requirements

* Node.js ≥ 20.11 (developed and tested on Node 26).
* MongoDB **replica set** (MongoDB Atlas or self-hosted ≥ 6). Transactions and change streams are
  required; the API refuses to start on a standalone server.
* S3-compatible bucket (AWS S3, Cloudflare R2, MinIO, DigitalOcean Spaces…) with public-read access
  through a CDN/base URL for `avatars/*`.
* HTTPS for the app and API (Shopify and the WooCommerce plugin refuse plain HTTP).

## Secrets

Generate once per environment and store in your secret manager — never in the repository, never in
`.env.example`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"     # JWT_ACCESS_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"  # CREDENTIALS_ENCRYPTION_KEY
```

`CREDENTIALS_ENCRYPTION_KEY` encrypts store credentials (AES-256-GCM). Losing or changing it makes every
stored Shopify token / WooCommerce secret unreadable (stores must reconnect). Back it up with the same
care as the database. Rotating it requires a re-encryption script (not yet written).

## Environment variables

| Variable | Required in prod | Notes |
|---|---|---|
| `NODE_ENV` | `production` | enables the production safety checks below |
| `PORT` | | default 4000 |
| `PUBLIC_API_URL` | ✓ | e.g. `https://api.dealmate.example` (used in OAuth/webhook URLs) |
| `PUBLIC_APP_URL` | ✓ | e.g. `https://dealmate.example` (links in emails) |
| `CORS_ORIGINS` | ✓ | comma-separated https origins of the web app |
| `TRUST_PROXY` | ✓ | number of proxies in front of the API (correct client IPs for rate limits) |
| `MONGODB_URI` | ✓ | replica-set URI |
| `JWT_ACCESS_SECRET` | ✓ | ≥ 32 chars |
| `CREDENTIALS_ENCRYPTION_KEY` | ✓ | 32 bytes, base64 |
| `WORKER_ROLE` | ✓ | `api` / `worker` / `all` |
| `RATE_LIMIT_STORE` | | must be `mongo` in production (default) |
| `REALTIME_ADAPTER` | | must be `mongo` in production (default) |
| `STORAGE_DRIVER` | ✓ | must be set explicitly in production: `s3` (permanent) or `local` (temporary, see below) |
| `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `STORAGE_PUBLIC_BASE_URL` | with `s3` | object storage |
| `UPLOAD_DIR` | | `local` driver only; default `./uploads`, or `<os tmpdir>/dealmate-uploads` on Vercel |
| `S3_REGION`, `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE` | | provider-specific (R2/MinIO need endpoint) |
| `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET` | for Shopify | Partner Dashboard → app → client credentials |
| `SHOPIFY_API_VERSION` | | default `2026-10`; review quarterly |
| `SHOPIFY_SCOPES` | | must match `shopify-app/shopify.app.toml` |
| `PAYMENT_PROVIDER` | | `none` until a payment model is approved (see below) |
| `RESERVATION_HOLD_MINUTES`, `GROUP_MIN/MAX_DURATION_HOURS`, `PAYMENT_WINDOW_HOURS`, `FULL_GROUP_MAX_WAIT_HOURS`, `OPEN_GROUP_REVALIDATE_MINUTES`, `INTEGRATION_HEALTH_MAX_AGE_MINUTES` | | business timing; defaults documented in `.env.example` |
| `REQUIRE_VERIFIED_EMAIL`, `SMTP_URL`, `MAIL_FROM` | | email provider not chosen yet |
| `PRELAUNCH_ENABLED`, `PRELAUNCH_FETCH_PAGES`, `PRELAUNCH_MAX_DURATION_DAYS`, `PRELAUNCH_MAX_TARGET_UNITS`, `PRELAUNCH_MAX_UNITS_PER_MEMBER` | | Pre-Launch Groups (interest only, never payable); defaults true/true/30/500/20. `PRELAUNCH_FETCH_PAGES=false` stops the API from reading public product pages. See `docs/PRELAUNCH_GROUPS.md` |
| `ENABLE_SANDBOX_STORE` | | must be unset/false in production |

**The server refuses to start in production** when: secrets are missing; `ENABLE_SANDBOX_STORE=true`;
`STORAGE_DRIVER` is not set explicitly (or is `s3` without its credentials); rate limiting or realtime is not `mongo`; the replica-set requirement is disabled;
a CORS origin is not https; or `PAYMENT_PROVIDER` names an unknown or unconfigured provider. Any sandbox
store found in a production database is switched off at startup.

### Entry points

| Entry | Used by | What it runs |
|---|---|---|
| `backend/src/server.js` (`npm start` / `npm run dev`) | local development, VMs/containers | `listen()`, Socket.IO, background scheduler (per `WORKER_ROLE`) |
| default export of `backend/src/app.js` | Vercel (zero-config Express: the file at a recognised path that imports `express`) | an `http.Server` with Express + Socket.IO; MongoDB and the realtime adapter initialise lazily on the first request/handshake and are reused by warm instances |

Both share `backend/src/bootstrap.js` (database connection, integrations, payment validation).

**Realtime on Vercel** uses Vercel Functions' native WebSocket support (public beta, requires Fluid
Compute — on by default for new projects). The web app connects to `VITE_DEV_API_ORIGIN` with the
WebSocket transport only (Vercel has no sticky sessions, so long-polling cannot work). Each connection is
closed when the function reaches its maximum duration (300 s on Hobby); the client reconnects
automatically and refetches its data. Events cross instances through the MongoDB adapter
(`REALTIME_ADAPTER=mongo`).

**No background scheduler runs on Vercel**: reservation expiry / group lifecycle jobs need a separate
long-running worker (`WORKER_ROLE=worker`) or a scheduled trigger. Vercel also ignores `express.static()`,
so `STORAGE_DRIVER=local` uploads cannot be served there.

### Temporary: local upload storage in production (no S3)

Until a bucket is configured, production can run with `STORAGE_DRIVER=local` (set explicitly; the server
logs a warning at startup). Uploads (currently only profile avatars) are written to `UPLOAD_DIR` and
served by the API at `/uploads/...`. On Vercel `UPLOAD_DIR` defaults to `/tmp/dealmate-uploads`, the only
writable location.

**These files are not persistent.** They are lost on every redeploy and whenever an instance is recycled,
and they are not shared between instances: an avatar uploaded on one instance returns 404 from another.
Users whose file is gone fall back to their initials (the frontend handles a broken image). The database
keeps the stale `avatarPath`; the user fixes it by uploading again. Nothing else in the app depends on
uploaded files.

If the web app is served from a different origin than the API, set `VITE_ASSET_ORIGIN` in the frontend
build to the API origin so relative `/uploads/...` URLs resolve to the API.

To restore permanent storage: set `STORAGE_DRIVER=s3` and the four S3 variables. Avatars uploaded while on
local storage will need to be uploaded again.

---

## 1. Local development

```bash
cd backend && npm install && cp .env.example .env
# fill JWT_ACCESS_SECRET + CREDENTIALS_ENCRYPTION_KEY; set ENABLE_SANDBOX_STORE=true to try flows
npm run dev:db          # local MongoDB replica set (downloads mongod; no install needed)
npm run seed:sandbox    # development sandbox store
npm run dev             # API (WORKER_ROLE=all) on :4000
cd ../frontend && npm install && npm run dev   # http://localhost:5173
```

Local uploads use `STORAGE_DRIVER=local` (files under `backend/uploads`). Emails are written to the API log.

## 2. Staging

Mirror production (replica set, S3 bucket, https, `NODE_ENV=production`) with **separate** secrets,
database, bucket, Shopify development store and WordPress staging site. Run at least two `api`
instances and one `worker` to exercise the multi-instance paths. See the staging checklist in
`docs/STAGING_CHECKLIST.md`.

## 3. Production

### Backend
* Build: none (plain Node ESM). Install with `npm ci --omit=dev` in `backend/`.
* Start: `node src/server.js` with `WORKER_ROLE=api` (n instances) and `WORKER_ROLE=worker` (1–2 instances).
* Health: `GET /api/health` (liveness), `GET /api/health/ready` (database reachable) for the load balancer.
* Graceful shutdown on SIGTERM (stops jobs, closes sockets, drains HTTP, closes the DB).

### Frontend
* `cd frontend && npm ci && npm run build` → static files in `frontend/dist/`.
* Serve from a CDN/static host with SPA fallback to `index.html`.
* **Public website** (`/`, `/merchants`, `/how-it-works`, `/privacy`): the build writes `dist/merchants/index.html`,
  `dist/how-it-works/index.html` and `dist/privacy/index.html` with each page's own title, description, canonical, hreflang and Open Graph
  tags (link previews don't run JavaScript), plus `dist/sitemap.xml` and `dist/robots.txt`. Hosts must serve
  those files before the SPA fallback (`frontend/vercel.json` does). Absolute URLs use `VITE_SITE_URL`
  (build time; default `https://www.dealmate-eg.com`). Set it if the site moves to another domain.
* **Login sessions** use a refresh cookie (`HttpOnly`, `Secure`, path `/api/auth`) that the web app
  sends to the API. Its `SameSite` is chosen from `PUBLIC_APP_URL` and `PUBLIC_API_URL`
  (`AUTH_COOKIE_SAMESITE=auto`, the default):
  * **Same site** (e.g. `www.dealmate-eg.com` + `api.dealmate-eg.com`, or `/api` on one domain): `Strict`.
  * **Different sites** (today: `www.dealmate-eg.com` → `dealmatebackend-one.vercel.app`): `None; Partitioned`.
    Without this the browser never sends the cookie, and every reload logs the user out. Safari blocks
    cookies across sites, so the recommended production setup is an `api.dealmate-eg.com` domain on the
    backend project. Then set `PUBLIC_API_URL` and `VITE_DEV_API_ORIGIN` to it, and the cookie becomes `Strict`.
  * The web app calls the API at `VITE_DEV_API_ORIGIN` with credentials, including `/api/auth/refresh`.
    `CORS_ORIGINS` must list every web-app origin (`https://www.dealmate-eg.com,https://dealmate-eg.com`).
* If assets (uploads) are served from another origin, set `VITE_ASSET_ORIGIN` at build time.

### Routing / load balancer
* `/api/*` → api instances. `/socket.io/*` → api instances with WebSocket upgrade enabled.
* Socket.IO long-polling needs **sticky sessions**; alternatively allow WebSocket only.
* Terminate TLS at the load balancer; set `TRUST_PROXY` to the number of proxy hops.

### Webhook URLs to register
| Source | URL |
|---|---|
| Shopify (orders, fulfillments, refunds, uninstall — registered per shop at install) | `https://<api>/api/webhooks/shopify` |
| Shopify compliance topics (in `shopify.app.toml`) | `https://<api>/api/webhooks/shopify` |
| WooCommerce plugin (returned to the plugin on connect) | `https://<api>/api/webhooks/woocommerce/<integrationId>` |
| Payment provider (when approved) | `https://<api>/api/webhooks/payments/<provider>` |

### Shopify app
1. Create the app in the Partner Dashboard; set `SHOPIFY_API_KEY` / `SHOPIFY_API_SECRET` in the
   secret manager (never in `.env.example`).
2. Fill the placeholders in `shopify-app/shopify.app.toml` (API host) and deploy it with Shopify CLI.
3. Install URL for merchants: `https://<api>/api/integrations/shopify/install?shop=<shop>.myshopify.com`.
4. Public apps must use expiring offline tokens (implemented: `expiring=1`, automatic refresh).

### WooCommerce plugin
Zip `woocommerce-plugin/dealmate-for-woocommerce/` and distribute it to merchants. Requirements: WordPress
≥ 6.4, WooCommerce ≥ 8.0, PHP ≥ 8.1, HTTPS, pretty permalinks (the REST API at `/wp-json/`), WP-Cron
running (webhook retries).

### Backups and recovery
* MongoDB: continuous backups / point-in-time restore (Atlas) or scheduled `mongodump` + oplog.
  Critical collections: users, useraddresses, stores, storeintegrations, groupposts, groupmembers,
  groupreservations, grouporders, customerorders, payments, paymenttransactions, refunds, shipments,
  auditlogs, webhookevents.
* Keep `CREDENTIALS_ENCRYPTION_KEY` with the backups' key escrow — encrypted credentials are useless without it.
* Object storage: enable versioning on the bucket.
* After a restore, the worker resumes lifecycles from persisted state (all transitions are idempotent).

### Monitoring and logs
* Logs are structured JSON (pino) on stdout with request ids; ship them to your log platform.
  Secrets, cookies and passwords are redacted.
* Alert on: `/api/health/ready` failures; `Lifecycle step failed` and `Job failed` log lines; webhook
  events with status `FAILED`/`REJECTED` (visible in Store operations → Webhook problems); integrations
  whose health is not `HEALTHY`; groups with a non-empty `lifecycle.lastError` (Store operations → Groups).

---

## Blocked / not production-ready

| Item | Status |
|---|---|
| Payment provider | **Requires business decision.** See "Payments" below. |
| Email delivery | **Blocked on provider choice.** `utils/mailer.js` logs in dev and logs an error in prod. |
| Shopify | **Implemented — not verified on a real store.** Needs Partner credentials + development store. |
| WooCommerce plugin | **Implemented — not executed.** No PHP runtime was available; static checks only. |
| Commission collection | Accrual records only; collection/settlement not designed. |
| Post-shipment returns | Not supported; handled manually by operations. |
| Encryption-key rotation script | Not implemented. |

### Payments — decisions required before enabling
1. **Merchant of record / who receives funds**: DealMate (then pays merchants) vs. merchant directly
   (marketplace split) — determines licensing (e.g. payment facilitator rules in Egypt) and refunds.
2. **Provider**: one that supports authorize-then-capture is strongly preferred (shares are only
   captured after the merchant accepts every order). Capture-first providers are supported but every
   merchant rejection becomes a refund.
3. **Authorization lifetime vs. payment window**: authorizations expire (often 7 days); `PAYMENT_WINDOW_HOURS`
   plus merchant confirmation time must fit inside it.
4. **Fees**: who pays provider fees, and whether they are shown in the member's share.
5. **Refund policy and timing** for merchant rejection, partial cancellation, and late captures.
6. **Commission collection**: deducted at payout, invoiced, or separate charge.

The provider interface (`modules/payments/providers/index.js`), webhook pipeline, idempotency, amount
checks, late-capture refunds and all-or-nothing orchestration are implemented and covered by tests with a
test-only provider that cannot be loaded outside `NODE_ENV=test`.
