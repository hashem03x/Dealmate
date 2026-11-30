# Store integrations

DealMate only runs purchasable groups for stores whose integration is connected, healthy, fully capable and
explicitly enabled. Everything else gets: *"This store isn't supported by DealMate yet…"* — and nothing is
created. That response now carries `details.prelaunch: true`: the customer can start a **Pre-Launch Group**
instead, which only records interest and never reaches an integration, a payment or an order
(`docs/PRELAUNCH_GROUPS.md`). A store becomes a partner — and its reached-target Pre-Launch Groups eligible
for revalidation — only through the readiness model below.

## Readiness model

Each concept is stored and checked separately (`backend/src/modules/stores/readiness.service.js`):

| Concept | Where | Check |
|---|---|---|
| Store verification | `Store.verificationStatus` | must be `VERIFIED` (set by DealMate ops) |
| Activation / suspension | `Store.status` | must be `ACTIVE` |
| Integration connection | `StoreIntegration.connectionStatus` | must be `CONNECTED` |
| Integration health | `StoreIntegration.health` | `HEALTHY` and checked within `INTEGRATION_HEALTH_MAX_AGE_MINUTES` |
| Capabilities | `StoreIntegration.capabilities` | all 12 mandatory capabilities supported **and** verified by a live probe |
| Group-buying switch | `Store.groupBuyingEnabled` | operator switch; can only be turned on when every check above passes (fresh probe) |

Mandatory capabilities: `productRead, variantRead, inventoryRead, bundlePricingValidation,
memberPriceAllocation, inventoryReservation, multiCustomerOrderCreation, multiAddressFulfillment,
shipmentTracking, orderStatusWebhooks, cancellation, refunds`.

The background scheduler re-probes connected integrations every `INTEGRATION_HEALTH_MAX_AGE_MINUTES / 2`.

## Adapter contract

`backend/src/modules/integrations/contract.js` defines the provider-independent interface:
`matchProductUrl, validateConnection, probeCapabilities, getStoreMetadata, resolveProductUrl,
getProduct, getInventory, getActiveDeals, createCustomerOrder, getOrderStatus, markOrderPaid,
getShipments, cancelOrder, refundOrder, verifyWebhook, parseWebhook`.

Pricing validation and member allocation are **provider independent** (`deals/pricing.js`). Adapters
only return the merchant's offer definition; DealMate checks it.

### Offer (bundle) model

A merchant offer has *components*. Each component declares how many units the bundle contains and the
merchant's authoritative per-unit allocated price:

```
Σ component.quantity × component.unitAmount  ===  bundlePrice        (exact, minor units)
```

If this doesn't hold, the offer is ineligible — DealMate never rounds or redistributes. Example
(EGP 1,300 set): grinder 1 × 800, beans 1 × 500, filters 1 × 0. An "any 3 for 1,500" deal is one
component: 3 × 500. Taxes must be included (`taxes_included: true`); per-member fees must be explicit.

Deal identity (`deals/dealIdentity.js`): `v1:<platform>:<storeId>:<productId>:<offerId>` — built from
authoritative ids, never from the pasted URL.

## Shopify (DealMate Shopify app)

> Merchant self-service (signup, connecting from the portal, onboarding checklist, store badge): see [MERCHANT_PORTAL.md](MERCHANT_PORTAL.md).


* **Install**: `GET /api/integrations/shopify/install?shop=<x>.myshopify.com` → OAuth authorization code
  grant → `GET /api/integrations/shopify/callback`. HMAC and `state` are verified; the token is requested
  with `expiring=1` (expiring offline tokens are mandatory for public apps). Access tokens (1 h) are
  refreshed automatically with the rotating refresh token. Credentials are AES-256-GCM encrypted.
* **New stores start in `PENDING_REVIEW` with group buying off.**
* **API**: Admin GraphQL, version `SHOPIFY_API_VERSION` (default `2026-10`).
* **Offers from Shopify Bundles (no setup)**: every product made with the Shopify Bundles app is a group
  offer automatically. It's read from the parent variants' `productVariantComponents`
  (`shopify/bundles.js`).
  * **Bundle price**: the bundle product's price. **Items**: the component products, with their
    quantities. Members choose the component variants they want (size, colour…) and receive exactly
    those. Orders are created for the component variants, never the parent bundle variant, which can't
    be split between people.
  * **Each member's share**: the bundle price is split over the items in proportion to their regular
    prices (cheapest eligible variant). Amounts are rounded in piastres so they add up exactly; when a
    remainder can't be spread evenly, one unit carries the extra piastre.
  * **Multi-option bundles**: when all options have the same price and the same products/quantities,
    they become one offer where each member picks their own option. Otherwise each option is its own offer.
  * **The usual checks apply**: the bundle must cost no more than its parts; items must be active and
    in stock; prices must include tax (Shopify → Settings → Taxes and duties → "Include sales tax in
    product price"), or the items must be untaxed. A failing check is shown with its reason, not
    hidden as "no offer".
  * **Price changes**: if the merchant changes the bundle or an item's price, open groups are re-checked
    and stop if the offer changed (offer fingerprint).
* **Advanced offers (optional)**: on install DealMate creates the app-owned metaobject type `$app:dealmate_group_offer`
  (merchant-editable in Shopify admin → Content → Metaobjects). Fields:
  `title, description, product (product reference), bundle_price, components (JSON), max_units_per_member,
  member_fees (JSON), conditions (JSON), taxes_included, discount_id, starts_at, ends_at, active`.
  `components` example: `[{"key":"tee","title":"Tee","quantity":3,"unit_price":"500.00","variant_ids":[4401,4402]}]`.
  If `discount_id` is set, the discount must be `ACTIVE`.
* **Orders**: a Shopify order has one shipping address, so each member gets **their own order**: a draft
  order with explicit per-line `priceOverride`, the member's address, `reserveInventoryUntil`, tags
  `dealmate`, `dealmate-group-<groupId>`, `dealmate-co-<customerOrderId>`, then `draftOrderComplete` with
  "due on receipt" payment terms (payment pending). The `dealmate-co-…` tag makes retries idempotent.
  Orders are created only after every member's share is secured (see "Lifecycle" below). Egyptian
  addresses carry an ISO 3166-2 governorate code as `provinceCode`.
* **Payment recording**: `orderMarkAsPaid` — only after DealMate's payment provider captured the share.
* **Cancellation**: `orderCancel` with restock and customer notification, **without** a Shopify-side
  refund — the member is refunded through DealMate's payment provider, so Shopify must not record a
  second refund. `refundOrder` reverses unfulfilled orders only; post-shipment returns are refused
  (`NOT_SUPPORTED`) and handled manually.
* **Tracking**: `order.fulfillments.trackingInfo`, triggered by `orders/*` and `fulfillments/*` webhooks;
  DealMate re-reads the order from the API instead of trusting payloads. Per-order status never moves
  backwards on stale data.
* **Webhooks**: `POST /api/webhooks/shopify`, HMAC-SHA256 (base64) of the raw body with the app's client
  secret (`SHOPIFY_API_SECRET`), constant-time compared; missing/invalid signature → 401. Deduplicated by
  `X-Shopify-Event-Id` / `X-Shopify-Webhook-Id`; a request is answered 200 only after it was processed and
  recorded (failures → 500, Shopify retries).
* **Mandatory privacy compliance webhooks** (`compliance.service.js`), subscribed app-wide in
  `shopify.app.toml` at `https://dealmatebackend-one.vercel.app/api/webhooks/shopify`. The shop in the
  signed body must match `X-Shopify-Shop-Domain` (else 400); unknown shops are acknowledged with 200.
  DealMate stores no Shopify customer ids, so a customer is matched **inside the requesting store only**
  by the store's order ids (`orders_requested` / `orders_to_redact`), contact email and phone.
  * `customers/data_request` — compiles that store's records for the customer (customer orders with
    contact + shipping snapshot, lines and amounts; group-membership address snapshots; shipments) into
    a report stored **encrypted** in `ComplianceRequest`. Operations read it with
    `GET /api/admin/compliance-requests/:id/report` (admin only, audited, `no-store`) and send it to the
    merchant. Nothing is exposed publicly.
  * `customers/redact` — removes `contact` and `shippingAddress` from the matching customer orders and
    the address snapshot from their group memberships (`redactedAt` set). Kept for accounting/tax
    retention: amounts, lines, statuses, the store's order reference, payments, commissions. DealMate
    user accounts and address books are never touched (the user's own relationship with DealMate).
    Orders still in progress are redacted too and counted in `inFlightOrders` for follow-up.
  * `shop/redact` — same end state as `app/uninstalled` (connection revoked, group buying off, open
    groups cancelled), deletes stored credentials/tokens/webhook secret, removes personal data from all of
    the store's customer orders and memberships, and purges earlier export reports. The `Store` record
    and financial records remain (referenced by orders and commissions).
  * All three are idempotent; `GET /api/admin/compliance-requests` lists requests without personal data.
  * Publish the subscription: fill `client_id` in `shopify-app/shopify.app.toml`, then
    `cd shopify-app && shopify app deploy` (Shopify CLI 5.1). Test a delivery:
    `shopify app webhook trigger --topic customers/redact --address https://dealmatebackend-one.vercel.app/api/webhooks/shopify --client-secret <client secret>`.
* **OAuth**: HMAC-verified callback; `state` is single-use, expires in 10 minutes, and must match a
  cookie set on the installing browser (install-CSRF protection).
* **Tokens**: expiring offline tokens (`expiring=1`), refreshed automatically; with several API
  instances only one refreshes a given store at a time (MongoDB lease), the others wait for the result.
* **Unsupported products (rejected)**: gift cards, subscription-only products (`requiresSellingPlan`),
  and bundles nested inside a bundle. Shopify Bundles products themselves are supported (see above). Automatic discounts are not applied to DealMate
  orders (`acceptAutomaticDiscounts: false`); the merchant's offer definition is the price source.
* **Storefront (theme app extension)**: `shopify-app/extensions/dealmate-group-buy`. This is the only
  way DealMate touches the online store, as the App Store requires. The app never edits theme code: no
  Asset API, no ScriptTag, and no copy-paste snippets for merchants.
  * **What it is**: one app block, "DealMate group buy" (`blocks/group-buy-button.liquid`), available on
    product templates only. It renders a "Buy together on DealMate" button (English/Arabic, follows the
    storefront language).
  * **Where it links**: `https://www.dealmate-eg.com/start?url=<shop.url><product.url>?variant=<id>`. That is
    the product's URL on the store's primary domain, which is what `resolveDealUrl` matches. A ~1 KB script
    swaps in the currently selected variant at click time.
  * **Merchant settings**: button text; show/hide the explanation; style and colours; an optional
    "only show on products tagged …" filter (e.g. `dealmate`) so the button appears only on products with
    an offer.
  * **Off by default.** The merchant adds the block in Online Store → Themes → Customize → Product → Add
    block → Apps. The install success page links straight there:
    `https://<shop>/admin/themes/current/editor?template=product&addAppBlockId=<SHOPIFY_API_KEY>/group-buy-button&target=mainSection`
    (`themeEditorUrl` in `oauth.js`). Nothing is added until the merchant saves.
  * **Uninstall**: Shopify removes app blocks automatically, so no code is left in the theme.
  * **Requirement**: the block can only be placed on Online Store 2.0 (JSON-template) themes. Vintage
    themes are not supported.
  * **Deployed with the app**: `cd shopify-app && shopify app deploy` (the extension ships as part of
    the app version). Preview on a development store with `shopify app dev`. `shopify app build` runs
    Theme Check.
  * **Tests**: `backend/test/shopify-theme-extension.test.js`.
* **Config**: `shopify-app/shopify.app.toml`.

**Status: IMPLEMENTED — NOT VERIFIED ON REAL STORE.** API shapes were checked against the 2026-10
reference docs; nothing has been executed against a real shop. Needs a Shopify Partner app
(API key/secret in the secret manager), a "Due on receipt" payment terms template in the store, and
real offers defined by the merchant. Run `docs/STAGING_CHECKLIST.md` → Shopify.

## WooCommerce (DealMate for WooCommerce plugin)

Source: `woocommerce-plugin/dealmate-for-woocommerce/` (PHP ≥ 8.1, WooCommerce ≥ 8, HPOS compatible).

1. DealMate ops registers the store in **Store operations → Register WooCommerce store** and gets a
   one-time connection code (24 h).
2. The merchant enters the DealMate API URL and code under **WooCommerce → DealMate**. The plugin calls
   `POST /api/integrations/woocommerce/connect`; the site's host must match the registered domain.
   DealMate returns two secrets (API and webhook), stored encrypted on the DealMate side.
3. Ops runs a health check, verifies the store, and switches group buying on.

**Signing** (both directions): `hex(HMAC-SHA256(secret, METHOD\nPATH_WITH_QUERY\nTIMESTAMP\nNONCE\nsha256(body)))`
in `X-DealMate-Signature`, with `X-DealMate-Timestamp` (±300 s) and `X-DealMate-Nonce` (replay-protected
in the plugin). Outbound calls go through the SSRF-guarded client (HTTPS, public IPs only, no redirects).

**Plugin REST** (`/wp-json/dealmate/v1`): `status, resolve, products/{id}, products/{id}/offers,
inventory, orders, orders/{id}, orders/{id}/shipments, orders/{id}/mark-paid, orders/{id}/cancel,
orders/{id}/refund`.

**Offers**: per-product JSON in the "DealMate group offers" product field (same schema as Shopify).
Third-party bundle plugins are deliberately *not* read — their APIs differ.

**Orders**: one WooCommerce order per member (`pending`, stock reduced = reserved), idempotent on the
DealMate reference. Optional "review each order" setting → `PENDING_REVIEW` until the merchant
accepts/rejects in the order's DealMate panel, where they also add tracking per shipment. The WooCommerce
Shipment Tracking extension is read if installed.

**Webhooks** (plugin → DealMate): the event id is inside the signed body; DealMate rejects replays of
a signed request (nonce cache) and processes each event id once. Failed deliveries retry up to 5 times
with backoff through WP-Cron.

**Requirements**: WordPress ≥ 6.4 (`Requires Plugins: woocommerce`), WooCommerce ≥ 8.0 (HPOS
compatible), PHP ≥ 8.1, HTTPS, pretty permalinks, stock management enabled, WP-Cron running.
Deleting the plugin removes its stored connection and secrets (`uninstall.php`).

### WooCommerce compatibility policy
| Product / plugin | Supported | Why |
|---|---|---|
| Simple and variable products with a DealMate offer | ✓ | prices come from the DealMate offer definition |
| Variations using "Any …" attributes | ✗ (not offered) | the customer's choice can't be sent back as a distinct variation |
| Grouped, external, bundle (WooCommerce Product Bundles), composite, subscription, other plugin types | ✗ (refused: `UNSUPPORTED_PRODUCT_TYPE`) | per-item allocation can't be guaranteed |
| Coupons, dynamic-pricing and cart-discount plugins | not applied | DealMate orders are created with explicit line totals; cart rules never run |
| WooCommerce Shipment Tracking extension | ✓ read-only | tracking items are reported to DealMate |

**Status: IMPLEMENTED — NOT VERIFIED ON REAL STORE.** No PHP runtime was available in the build
environment, so the plugin has not been executed. Automated *static* checks run with the backend tests
(`backend/test/woocommerce-plugin.test.js`: file guards, bracket balance, every hooked/routed method
exists, every route requires the signature, signing format matches the Node side, admin capability +
nonce checks). Before release, run `php -l` on every file with PHP 8.1 and the latest PHP, and work
through `docs/STAGING_CHECKLIST.md` → WooCommerce.

## Lifecycle at the integration boundary

1. Group fills (quantity-based) → offer, prices and stock re-checked with the store.
2. Every member secures their share (authorize; or capture if the provider can't authorize).
   **No merchant order exists before this point.**
3. Linked merchant orders are created (one per member, own address, idempotent per member).
4. When the merchant accepted every order, authorized shares are captured; then each merchant order is
   marked paid.
5. All-or-nothing: a missed payment deadline, failed capture or any merchant rejection cancels every
   merchant order and voids/refunds every share.
6. After payment: each customer order tracks its own shipments; the group aggregate moves
   PROCESSING → PARTIALLY_SHIPPED → SHIPPED → PARTIALLY_DELIVERED → COMPLETED (all delivered).

The deal lock (one active group per store + product + offer) is held from OPEN until the purchase is
resolved (PAID) or abandoned (refund/terminal state).

## Sandbox adapter (development and tests only)

`integrations/sandbox/` implements the full contract over a fixture catalog (tee, brew set with unequal
allocation, towels, and an intentionally ineligible mug offer). It is registered only when
`ENABLE_SANDBOX_STORE=true` (or in tests), refuses to run when `NODE_ENV=production`, and is labelled
"Sandbox" everywhere in the UI.
