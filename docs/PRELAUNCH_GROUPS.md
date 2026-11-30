# Open-web group buying: Pre-Launch Groups

Customers can start or join a group for a product from **any website**, including stores that are not DealMate partners. For those stores the group is a **Pre-Launch Group**: a demand-validation record that collects who wants the product and how many, and that DealMate uses to invite the store to partner.

> **Business rule:** A non-partner store's Pre-Launch Groups never become payments, purchases or orders. That can only happen after the store officially partners with DealMate, the product is revalidated through the store's integration, and each member explicitly accepts the final offer. Even then, the purchase happens in a normal partner group.

## Partner Groups vs. Pre-Launch Groups
| | Official Partner Group | Pre-Launch Group |
|---|---|---|
| **Store** | Verified, integrated, healthy, every capability, approved (`evaluateReadiness().eligible`) | Any public website (or a registered store that isn't eligible yet) |
| **Product data** | Authoritative, from the store's integration | Read from the public page or typed by customers. **Unverified** |
| **Price / stock** | Verified and revalidated | Informational only, labelled "not verified", never used for money |
| **Joining** | Hold → confirm, with a shipping address | Free and immediate: variant, quantity and an optional note. No address |
| **Payment / orders / shipping** | The existing lifecycle (payments when a provider is enabled) | **Impossible**, enforced on the server |
| **Collections** | `GroupPost`, `GroupMember`, `GroupReservation` | `PrelaunchGroup`, `PrelaunchMember` (plus `ExternalStore`, `PrelaunchProduct`, `PrelaunchReport`) |
| **Web routes** | `/groups/:id`, `/start` | `/prelaunch/:id`, `/prelaunch/start` |

**Partner flows are unchanged.** A domain that belongs to an eligible DealMate store is refused for Pre-Launch (`409 PARTNER_STORE`) and goes through the regular flow. An unsupported store still returns `422 STORE_NOT_SUPPORTED` from `POST /api/deals/resolve`, now with `details.prelaunch: true`, so the web app can offer a Pre-Launch Group instead.

## Payment and order protection (server-side)
Defence in depth, independent of the UI:
1. **Separate collections.** Every money and order record (`Payment`, `CustomerOrder`, `GroupOrder`, `Commission`, `Shipment`) references a `GroupPost`. The purchase lifecycle (`advanceGroup`), the payment API and merchant order submission only ever load `GroupPost`.
2. **Explicit service guards** (`prelaunch/guards.js`):
   - `startPayment` → `409 PRE_LAUNCH_NOT_PURCHASABLE` for a Pre-Launch id.
   - `applyProviderEvent` ignores and audits (`payment.prelaunch_refused`) any provider event for a payment tied to a Pre-Launch Group.
   - `advanceGroup` returns without acting.
3. **Model hooks.** `pre('validate')` on `Payment`, `CustomerOrder`, `GroupOrder`, `Commission` and `Shipment` (via its customer order) refuses to create a record that points at a Pre-Launch Group, even from code that bypasses the services.
4. **The state machine has no money states** (see below). No endpoint accepts a status from a client, and the admin status endpoint only allows `STORE_OUTREACH`, `PARTNERSHIP_PENDING` and `CANCELLED`.
5. **Nothing payable is collected.** Members give no address, phone or payment data, and the API marks every Pre-Launch Group `purchasable: false`.

`backend/test/prelaunch.test.js` (C) proves these: payment API, direct model creation, webhook capture, lifecycle, and admin status attempts.

## Lifecycle
```
OPEN ──► COMPLETED ──► STORE_OUTREACH ──► PARTNERSHIP_PENDING ──► PARTNER_APPROVED ──► REVALIDATION_REQUIRED ⇄ READY_FOR_CONFIRMATION
 ├─► EXPIRED                                              (store becomes an active partner)   (product/price/stock/fees re-checked)
 └─► CANCELLED ◄── any non-terminal state
```
- **COMPLETED:** the requested-units target was reached. It is **not** a purchase, the store has not accepted anything, and nothing was charged.
- **Reached-target groups follow the store's partnership status automatically:**
  - `CONTACTED` → `STORE_OUTREACH`.
  - `IN_NEGOTIATION`, `APPROVED` or `INTEGRATION_PENDING` → `PARTNERSHIP_PENDING`.
  - `ACTIVE_PARTNER` → `PARTNER_APPROVED`.
  - If the store stops being an active partner, groups being converted fall back to `PARTNERSHIP_PENDING`, and any final offer and member answers are cleared.
- **One recruiting group per product:** the `activeProductKey` unique index, released when the group leaves `OPEN`. A product can then collect more groups.
- **Counters and atomicity:**
  - Units are counted separately from people: `requiredQuantity` (target), `requestedQuantity` (units requested by active members), `confirmedQuantity` (units of members who accepted the final offer) and `memberCount`.
  - Joining is one guarded, atomic increment (`requestedQuantity + q ≤ requiredQuantity`) inside a transaction that also creates the membership.
  - The unique `(group, user)` index for active members prevents duplicates, so concurrent joins never overfill.
  - Pre-Launch Groups have no holds. "Reserved" stock is never claimed.
- **Expiry:** the `prelaunch.expire` job expires `OPEN` groups at their deadline (1–`PRELAUNCH_MAX_DURATION_DAYS` days).

## Store and product identity
- **Store:** the normalized hostname (lower-case, `www.` and trailing dot removed).
  - Different subdomains are different stores; for example, `a.myshopify.com` ≠ `b.myshopify.com`.
  - The display name (the page's `og:site_name` or the domain) is never used for identity.
- **Product:** host + path (+ identifying query) after `canonicalizeDealUrl()`.
  - Removed: tracking parameters, fragments and trailing slashes.
  - Also removed: variant-selection parameters (`variant`, `color`, `size`, `attribute_*`…) and `/collections/…` or locale prefixes before `/products/<handle>`.
  - If the page declares a `<link rel="canonical">` on the same store, that key is added as an alias, so `item.php?id=7` and `/products/scarf` become one product.
  - The originally submitted URL is kept for reference.

## Reading product pages (SSRF-safe)
`utils/pageFetch.js` reads a product page only to **suggest** a title, image, description and displayed price, which the customer reviews and can correct.
- **What is fetched:**
  - https only, default ports, no credentials, no IP literals or internal host names.
  - Every redirect hop is re-validated (at most 4), and https → http is refused.
- **Connection safety:** connections go through the shared guarded agent. Its DNS lookup refuses private, loopback, link-local, CGNAT, multicast and other non-public addresses at connect time, which also defeats DNS rebinding.
- **Response limits:** only `text/html` or `application/xhtml+xml` is read, at most 1.5 MB, within an 8 s total budget.
- **Parsing:**
  - The HTML is parsed as text: Open Graph and Twitter meta tags, JSON-LD `Product`, and `<title>`. Scripts never run.
  - Values are entity-decoded, stripped of markup and of control and bidi-override characters, and length-limited.
  - Images must be public https URLs. The server never fetches images.
- **Errors:** network errors are never returned to the client. A failed read just means manual entry (`extraction: FAILED`).
- **Configuration:** `PRELAUNCH_FETCH_PAGES=false` disables page reading entirely.
- **Rate limit:** `POST /api/prelaunch/preview` is limited to 10 per minute per user.

## Partner conversion
1. Operations update the external store's partnership status (audited).
2. **`ACTIVE_PARTNER` requires a linked DealMate store** that passes the existing eligibility: verified, connected, healthy, every mandatory capability, and group buying approved. Its verified domains (which come from the Shopify or WooCommerce connection) must include this store's domain. This covers ownership, domain, integration, capability and approval checks in one place.
3. Reached-target groups move to `PARTNER_APPROVED`, and members are notified.
4. Operations mark groups for revalidation, per group or all of a store's approved groups.
5. **Revalidation** (`POST /api/admin/prelaunch/groups/:id/revalidate`) reads the product through the partner's integration and checks:
   - the product exists and has an eligible group offer;
   - available stock covers the requested units (untracked inventory counts as available);
   - the current price against the price members saw.

   Operations must also confirm shipping and fulfilment (`shippingConfirmed: true`, plus a shipping note and optional terms).
   - **Any problem** (`PRODUCT_UNAVAILABLE`, `NO_GROUP_OFFER`, `OUT_OF_STOCK`, `INSUFFICIENT_STOCK`, `OFFER_NOT_ELIGIBLE`, `PRICE_CHANGED`, `PARTNER_NOT_READY`) keeps the group in `REVALIDATION_REQUIRED` with a `blockedReason`, and members are notified.
   - **A price change** must be accepted explicitly (`acceptPriceChange: true`) to publish the final terms.
6. **`READY_FOR_CONFIRMATION`:** each member must explicitly accept (`acceptTerms: true`) or decline.
   - Accepting records consent and returns the partner product link.
   - The member then joins through the **normal partner flow** (exact variant, address, holds, and payment once that group fills).
   - **Nothing is converted automatically:** no order or payment is ever created because a store's status changed.

## Demand analytics (operations)
All figures are live aggregations. None identifies a customer.
- **Interested customers:** distinct customers with an active membership in a non-cancelled group, counted once per store.
- **Requested units:** the sum of those memberships' units. Units are not people.
- **Other figures:** groups created, active groups, groups that reached their target, expired groups, products requested, accepted units, and first and latest interest.
- **Breakdowns:** per product, and per requested variant.
- **Labelling:** everything is labelled as interest, never as orders, sales or revenue.

**Tools:**
- Search, partnership-status filter and sorting.
- **CSV exports:** all stores, or one store's products. Cells are formula-escaped.
- **Outreach summary:** in English and Arabic, built from the same figures. Operations copy it, and DealMate never sends it.

## API
Customer (`/api`):

| Method & path | Purpose |
|---|---|
| `POST /prelaunch/preview` | `{ url }` → store and partnership status, existing product or suggested details (`extraction`: EXISTING/EXTRACTED/PARTIAL/FAILED), existing open group, limits |
| `POST /prelaunch/groups` | Create (`Idempotency-Key`). `{ url, product?, targetQuantity, durationDays, lines[{options, quantity}], note? }`. Customers only |
| `GET /prelaunch/groups?search&store&cursor` | Open Pre-Launch Groups |
| `GET /prelaunch/groups/:id` | Detail: members by first name + initial, variant demand, viewer membership |
| `POST /prelaunch/groups/:id/join` | Join (`Idempotency-Key`). `{ lines, note? }` |
| `POST /prelaunch/groups/:id/leave` · `/cancel` | Leave (member) / cancel (creator), while `OPEN` |
| `POST /prelaunch/groups/:id/final-offer` | `{ decision: 'ACCEPT', acceptTerms: true }` or `{ decision: 'DECLINE' }` |
| `POST /prelaunch/groups/:id/report` | `{ reason: NOT_A_PRODUCT/SPAM/SCAM/OFFENSIVE/OTHER, details? }` |
| `GET /me/prelaunch-groups?state=active\|ended` | The customer's Pre-Launch Groups |

Admin (`/api/admin/prelaunch`, admin role; every change is audited):

| Method & path | Purpose |
|---|---|
| `GET /stores?search&status&sort` · `GET /stores.csv` | Store demand overview · CSV |
| `GET /stores/:id` · `GET /stores/:id/export.csv` | Store detail (totals, products, variants, groups, audit) · product CSV |
| `GET /stores/:id/outreach` | Outreach message `{ en, ar }` |
| `PATCH /stores/:id` | `name`, `logoUrl`, `notes`, `partnershipStatus`, `partnerStoreId`, `blocked`/`blockedReason` (blocking cancels open groups) |
| `POST /stores/:id/revalidation` | Mark all `PARTNER_APPROVED` groups for revalidation |
| `GET /products?reported&unreviewed` · `PATCH /products/:id` | Review / correct / block submitted products, resolve reports |
| `GET /groups` · `GET /groups/:id` | Groups, with decision counts, final offer, history and audit |
| `POST /groups/:id/status` | `STORE_OUTREACH`, `PARTNERSHIP_PENDING` or `CANCELLED`, with a reason |
| `POST /groups/:id/revalidation` · `POST /groups/:id/revalidate` | Mark for revalidation · revalidate (returns `result.ok`, or `result.code` when blocked) |

## Environment
| Variable | Default | Meaning |
|---|---|---|
| `PRELAUNCH_ENABLED` | `true` | Allow creating Pre-Launch Groups |
| `PRELAUNCH_FETCH_PAGES` | `true` | Read public product pages for suggested details |
| `PRELAUNCH_MAX_DURATION_DAYS` | `30` | Longest a Pre-Launch Group can stay open |
| `PRELAUNCH_MAX_TARGET_UNITS` | `500` | Largest target |
| `PRELAUNCH_MAX_UNITS_PER_MEMBER` | `20` | Units one person can request |

**Database:** new collections only (`externalstores`, `prelaunchproducts`, `prelaunchgroups`, `prelaunchmembers`, `prelaunchreports`). Their indexes are created at startup (`syncIndexes`). No existing collection or index changed, so no migration is needed.

## Known limitations
- **Page reading is best effort.** Pages behind bot protection, or built only by client-side JavaScript, fall back to manual details.
- **Variant mapping is manual.** Free-text options (e.g. "Size: M") are not mapped to partner variants. Members pick their exact variant in the partner group after accepting.
- **Partner-side quantities differ.** A partner's group offer has a fixed bundle size, so the units members requested in a Pre-Launch Group may need several partner groups.
