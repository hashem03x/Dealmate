# DealMate

Social group buying for stores with a working DealMate integration. A customer pastes a product link,
DealMate reads the store's bundle offer through the integration, and other customers claim the rest of
the bundle. When every item is claimed, the store gets one linked order per customer — each with its own
address, payment and tracking.

For stores that aren't DealMate partners yet, customers can start a **Pre-Launch Group** from any product
link. It only collects interest (who wants it, which variant, how many): no payment, no order. Operations use
the aggregated demand to invite the store to partner (see `docs/PRELAUNCH_GROUPS.md`).

```
backend/                 Node.js (ESM) + Express 5 + MongoDB/Mongoose + Socket.IO   — modular monolith
  src/modules/           auth, users, stores, deals, integrations/{shopify,woocommerce,sandbox},
                         groups, reservations, orders, payments, shipments, commissions,
                         notifications, admin, audit, merchant, prelaunch (open-web demand)
  src/jobs/              reservation sweeper, group expiry, lifecycle worker, integration health
  test/                  vitest + supertest against a real in-memory MongoDB replica set
frontend/                React 19 + TypeScript + Vite + MUI 9 + FontAwesome + React Router 7 + TanStack Query
woocommerce-plugin/      "DealMate for WooCommerce" WordPress plugin (merchant side)
shopify-app/             Shopify app configuration
docs/                    INTEGRATIONS.md, DEPLOYMENT.md, MERCHANT_PORTAL.md, PRELAUNCH_GROUPS.md
```

## Run locally

Requires Node.js ≥ 20.11. No MongoDB install needed — the dev script downloads one.

```bash
# 1. API
cd backend
npm install
cp .env.example .env          # then fill JWT_ACCESS_SECRET and CREDENTIALS_ENCRYPTION_KEY (commands inside)
                              # and set ENABLE_SANDBOX_STORE=true to try the flows without a real store
npm run dev:db                # terminal 1: local MongoDB replica set on :27017
npm run seed:sandbox          # once: registers the development sandbox store
npm run dev                   # terminal 2: API on :4000

# 2. Web app
cd ../frontend
npm install
npm run dev                   # terminal 3: http://localhost:5173 (proxies /api to :4000)

# Optional: make yourself a platform admin (register in the app first)
cd ../backend && npm run create-admin -- you@example.com
```

Sandbox links to paste into **Start a group**:
`https://sandbox.dealmate.test/products/everyday-cotton-tee`,
`…/home-brew-starter-set` (unequal split: 800 / 500 / free),
`…/bamboo-bath-towel`, `…/stoneware-mug` (intentionally ineligible offer).

## Tests

```bash
cd backend && npm test        # API, lifecycle, security, infrastructure, plugin static checks
cd frontend && npm test       # i18n parity/coverage, RTL rendering, session refresh
cd frontend && npm run build  # type-check + production build
```

The app is bilingual: Arabic (RTL) and English (LTR). See `frontend/README.md`.

## Key rules enforced in code

* Only stores that pass every readiness check *and* have group buying switched on can be used
  (`stores/readiness.service.js`). Unsupported stores are rejected before anything is written.
* Prices, allocations, variants and stock come from the integration; the client never sends prices.
  Offers whose per-item prices don't add up exactly to the bundle price are refused (`deals/pricing.js`).
* Completion is by quantity per bundle component, never by member count.
* One active group per deal identity (`store + product + offer`), enforced by a unique partial index
  and held until the purchase is resolved — not just while recruiting.
* No merchant order before every member's share is secured; shares are captured only after the
  merchant accepts every order; a bundle is all-or-nothing (voids/refunds otherwise).
* Holds are atomic, guarded single-document updates; expired holds are released by the sweeper.
* Group state is backend-owned (`groups/stateMachine.js`); there is no API that accepts a status.
* Store credentials are encrypted at rest and never serialised; webhook signatures are verified;
  every outbound call goes through the SSRF guard (public addresses only, checked at connect time).
* Pre-Launch Groups (non-partner stores) can never be paid for, ordered or shipped: separate
  collections, explicit service guards and model hooks on Payment / CustomerOrder / GroupOrder /
  Commission / Shipment. Product pages are read only to suggest details, through the SSRF guard
  (`utils/pageFetch.js`), and those details are shown as unverified.

See `docs/INTEGRATIONS.md`, `docs/PRELAUNCH_GROUPS.md`, `docs/MERCHANT_PORTAL.md`, `docs/DEPLOYMENT.md` and `docs/STAGING_CHECKLIST.md` for platform details,
deployment (local / staging / production) and what is still blocked.
