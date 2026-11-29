# Merchant portal

Store owners register on DealMate, connect their Shopify or WooCommerce store, follow an onboarding checklist and monitor their store's groups. Merchants never create, join or change groups, and they never see customers' personal details.

## Accounts and roles
| Role | Who | Can |
|---|---|---|
| `user` | Customers (`/register`) | Shop, create and join groups |
| `merchant` | Store owners (`/merchant/register`) | Manage their own stores' profile and connection, view their own stores' groups |
| `admin` | DealMate operations (set in the database only) | Everything under `/api/admin` |

- **Signup:** `POST /api/merchant/register` uses the same auth system (`auth.service.register`), the same password rules and the same refresh cookie.
- **Roles can't be self-assigned.** The role is set by server code only. The customer route ignores any `role` field, and a merchant is never an admin.
- **Merchant accounts can't take part in groups.** They are refused (`403 MERCHANT_ACCOUNT`) on `POST /api/groups`, `POST /api/groups/:id/reservations` and `POST /api/reservations/:id/confirm` (the `customersOnly` middleware).
- **Ownership is checked on every merchant store endpoint.** Stores are loaded as `{ _id, owner: me }`, so another merchant's store returns 404. Customers and admins get 403 on `/api/merchant/*`.

## Store ownership: how it's proven
- **The signup URL claims nothing.** At signup the merchant declares a website (`Store.websiteUrl`). `Store.domains`, which is what customers' product links are matched against, stays empty until a verified connection.
- **Shopify:**
  - The portal issues a single-use, 10-minute install link (`ShopifyInstallClaim`, only the token's hash is stored), bound to the merchant, the store and the `*.myshopify.com` shop.
  - Shopify's OAuth (HMAC, state cookie, token exchange) authenticates the shop owner. Only then does the callback link the shop to the merchant. The store's domains come from Shopify (primary domain + myshopify domain).
  - A shop already managed by another merchant is refused (`409 STORE_ALREADY_OWNED`).
  - A shop installed earlier without the portal (e.g. from the App Store) has no owner. Connecting it through the portal attaches it to the merchant and removes the merchant's never-connected placeholder store.
- **WooCommerce:**
  - The portal issues the one-time plugin connection code. The plugin must connect from the declared website (`DOMAIN_MISMATCH` otherwise).
  - The domain is set only when DealMate's signed health check reaches the plugin on that site (`health.service.claimVerifiedDomain`).
  - A domain already held by another DealMate store makes the check fail. Nothing is claimed.
- **Duplicates:** registering a website whose domain a merchant already manages is refused (`409 STORE_ALREADY_REGISTERED`). Unowned stores can only be taken over through the verified connection above.

## Eligibility (unchanged, authoritative)
- **Source of truth:** `stores/readiness.service.evaluateReadiness().eligible`. The store must be active (not suspended), verified, connected, healthy (fresh check) and have every mandatory capability, and `groupBuyingEnabled` must be true.
- **Group creation and joining** keep enforcing it exactly as before.
- **The merchant checklist is derived from it on every request** (`merchant/onboarding.service.js`). It is never stored, and merchants can't override it.
- **Store status shown to the merchant:**
  - `ACTIVE`: eligible.
  - `AWAITING_ACTIVATION`: technically ready, waiting for DealMate to verify or switch group buying on.
  - `NOT_READY`.
  - `SUSPENDED`.
- **Connection states:** `NOT_CONNECTED`, `CONNECTION_PENDING` (WooCommerce code issued), `CONNECTED`, `VERIFICATION_REQUIRED` (connected but not yet confirmed by a check), `CONNECTION_ERROR`, `DISCONNECTED`.
- **The 12 checklist steps:**
  1. Account.
  2. Store details.
  3. Platform connected.
  4. Ownership verified.
  5. Credentials validated.
  6. Permissions/scopes (Shopify: `SHOPIFY_SCOPES`).
  7. Webhooks (`orderStatusWebhooks` capability).
  8. Health check.
  9. Catalogue access.
  10. Pricing and inventory.
  11. Group-buying capabilities.
  12. DealMate approval.

  Each step has `COMPLETED | PENDING | FAILED | ACTION_REQUIRED`, a detail, an action (`CONNECT | RECONNECT | RUN_CHECK | EDIT_STORE`) and the last check time.
- **Recalculation:** the status is recalculated on every read. Health checks run on the scheduler, after connection, and on demand (`POST …/health-check`, 30 s cooldown).

## API
| Method & path | Purpose |
|---|---|
| `POST /api/merchant/register` | Merchant account + first store (public, auth rate limit) |
| `GET /api/merchant/stores` · `POST /api/merchant/stores` | Own stores (with checklist) · add a store (max 5) |
| `GET/PATCH /api/merchant/stores/:storeId` | View · edit the public profile only (name, description, https logo URL, website, country, public contact; platform until connected). Other fields → 400 |
| `POST …/:storeId/shopify/install` | One-time Shopify install link (`{ shop }`) |
| `POST …/:storeId/woocommerce/connection-code` | One-time plugin code (not while connected) |
| `POST …/:storeId/health-check` | Re-run verification |
| `GET …/:storeId/dashboard` | Real counts from `GroupPost`: active (non-terminal), open, full, completed, distinct active participants |
| `GET …/:storeId/groups?status=active\|open\|full\|completed\|all&page=` | Paginated (20) group list with required/reserved/confirmed quantity and progress |
| `GET …/:storeId/groups/:groupId` | Per-item counters and confirmed units per option. No customer identities |
| `GET /api/stores/:slug` | Public store page (verified stores only) |
| `GET /api/groups?store=<slug>` | Public feed filtered to one verified store |
| `GET /api/public/badge?shop=<domain>` | `{ active: false }` or `{ active: true, name, url }`. CORS `*`, cached 5 min. Only eligible stores are active |

Admin additions:
- `GET /api/admin/stores` and `/stores/:id` now include `owner`, `websiteUrl`, `country`, `onboarding` and `activeGroups`.
- `GET /api/admin/users?role=merchant` lists merchants with `storesOwned`.
- Verification, suspension and group buying stay under the existing audited admin endpoints.

## Store badge
- **Shopify:** the app block `blocks/dealmate-badge.liquid` in the existing theme app extension `shopify-app/extensions/dealmate-group-buy`.
  - It can be used on any template, has style, alignment and description settings, and is in English and Arabic.
  - It renders hidden. `assets/badge.js` calls `/api/public/badge?shop={{ shop.permanent_domain }}` and reveals the badge only for `active === true` with an https URL.
  - Merchants add it from Customize → Add section → Apps → "DealMate badge", or from the portal's one-click theme-editor link (`themeEditor.badge`). No theme code is edited, and Shopify removes it on uninstall.
  - The DealMate API origin is set in the block (`dealmate_api`). Change it there if the API moves (e.g. to `api.dealmate-eg.com`).
- **WooCommerce (plugin 1.1.0):**
  - The Gutenberg block `dealmate/store-badge` (server-rendered, style option and show-description toggle) and the `[dealmate_store_badge]` shortcode (`style="light|dark|brand"`, `show_text="no"`) share one renderer (`includes/class-dealmate-badge.php`).
  - It asks the same public endpoint for this site's domain, caching the status for 10 min when active and 2 min otherwise. It prints nothing when the store is not connected or not active. No secrets are used or output.
- **Destination:** the store's public page `/stores/<slug>` (new), with the store profile and its open groups.

## Database changes (no migration needed)
- **`User.role`:** adds `merchant`.
- **`Store`:** adds the optional `owner`, `websiteUrl`, `country`, `description` and `publicContact { email, phone }`, plus a partial index on `{ owner, createdAt }`.
- **`GroupPost`:** adds the index `{ store, createdAt, _id }`.
- **New collection `ShopifyInstallClaim`:** a unique token hash and a TTL index.
- **`ShopifyOAuthState`:** adds an optional `claim`.
- **Existing stores keep `owner` unset.** They work as before and can be claimed through the verified connection.
- **Indexes are created at startup** (`syncIndexes`).

## Environment variables
- **None new.** It uses `PUBLIC_API_URL` (install links, WooCommerce API URL), `PUBLIC_APP_URL` (store page / badge links), and `SHOPIFY_API_KEY` and `SHOPIFY_SCOPES` as before.

## Deploying
1. **Deploy backend and frontend.**
2. **Release the Shopify app version** with the new block: `cd shopify-app && shopify app deploy`.
3. **Ship WooCommerce plugin 1.1.0** to WooCommerce merchants (zip `woocommerce-plugin/dealmate-for-woocommerce`).
4. **Check that `CORS_ORIGINS` includes the web app origin(s).** The badge endpoint itself is CORS-open.

## Known limitations
- **No plugin download link:** the WooCommerce step tells merchants to install the plugin file, but DealMate doesn't host a download yet.
- **WooCommerce PHP not run in WordPress:** the badge block and shortcode are covered by static tests only; they have not been run in WordPress (no PHP in this environment).
- **Shopify tested with mocks:** the connection was tested end-to-end with Shopify's network side mocked, not against a real shop.
- **Logos:** the logo is an https URL, not an upload (uploads aren't persistent on the current Vercel storage).
- **Store mix-ups need operations:** a merchant's placeholder for a domain that later turns out to belong to an admin-registered WooCommerce store needs DealMate operations to reassign.
