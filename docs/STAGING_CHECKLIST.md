# Staging validation checklist

Run on a staging environment configured like production (`NODE_ENV=production`, replica set, S3,
https, ≥ 2 `api` instances + 1 `worker`). Record the result of every step.

## Platform
- [ ] API refuses to start with `ENABLE_SANDBOX_STORE=true`, `STORAGE_DRIVER=local`, or a missing secret.
- [ ] `/api/health/ready` returns 200; stopping MongoDB makes it 503.
- [ ] Two browser tabs signed in for > 15 min keep working (refresh serialised); signing out in one tab ends the other on its next request.
- [ ] Password reset email arrives (once a provider is configured), link works once, old sessions are signed out.
- [ ] A notification created via instance A is received live by a browser connected to instance B.
- [ ] Rate limit triggers at the configured threshold across instances (e.g. 21 logins / 15 min from one IP).
- [ ] Avatar upload lands in the bucket as WebP, served from `STORAGE_PUBLIC_BASE_URL`; SVG upload rejected.
- [ ] Arabic and English on mobile and desktop: layout mirrors, no horizontal scroll, language persists after sign-out/in.

## Shopify (development store)
- [ ] Install via `/api/integrations/shopify/install?shop=…`; callback succeeds; store appears in Store operations as PENDING_REVIEW.
- [ ] Opening the callback URL in another browser (no state cookie) is refused.
- [ ] `$app:dealmate_group_offer` metaobject definition exists in the store admin; create an offer (equal split) and one with unequal per-item prices.
- [ ] Health check: every capability verified; webhook subscriptions present; "Due on receipt" payment terms template exists.
- [ ] Verify store + switch on group buying; refused while any check fails.
- [ ] Paste product URLs with locale/collection prefixes and tracking params → same deal.
- [ ] Gift card / subscription-only / Shopify Bundles parent products are rejected as unsupported.
- [ ] Wait > 1 h: API calls still work (expiring offline token refreshed); only one refresh happens with 2 instances.
- [ ] With a test payment provider in staging: create, fill, pay → one **separate order per customer**, each with its own shipping address (Egyptian governorate accepted), tags `dealmate-group-<id>`, `dealmate-co-<id>`, per-line prices equal to allocations, inventory reserved.
- [ ] Kill the worker mid-submission and restart → no duplicate orders (tag-based idempotency).
- [ ] Fulfil one order with tracking → that customer sees carrier/number; group shows partially shipped; deliver all → completed.
- [ ] Cancel one order in Shopify admin → that member refunded via the provider; group continues for others.
- [ ] Uninstall the app → integration REVOKED, open groups cancelled, members notified.
- [ ] Shopify webhook with wrong HMAC → 401 and listed under Webhook problems; redelivery of the same event processed once.

## WooCommerce (staging WordPress)
- [ ] Install plugin on WP ≥ 6.4 / WC ≥ 8.0 / PHP 8.1 and on the latest versions; activation without notices (`WP_DEBUG` on).
- [ ] HPOS enabled and disabled: orders created and read in both modes.
- [ ] Register store in Store operations, enter code in WooCommerce → DealMate; connection succeeds only from the registered domain.
- [ ] Health check passes (stock management on, HTTPS on).
- [ ] Offer JSON on a variable product; variation options show labels ("Color: Navy"); "Any …" variations not offered.
- [ ] Bundle/composite/grouped/subscription products are refused.
- [ ] Separate orders per member with Egyptian state (EGC, EGGZ…) and shipping address; stock reduced; idempotent on retry.
- [ ] "Review each order" setting: order waits for accept/reject in the DealMate panel; reject closes the group.
- [ ] Add tracking in the order panel → DealMate shows it; mark "All items have shipped".
- [ ] Unsigned / tampered / replayed requests to `/wp-json/dealmate/v1/*` are refused.
- [ ] Webhook delivery retries when DealMate is down (WP-Cron), and duplicates are processed once.
- [ ] Deleting the plugin removes `dealmate_connection` and `dealmate_require_review`.

## Group lifecycle
- [ ] Creator can claim up to required − 1 units; joining fills by quantity; holds expire after the configured minutes.
- [ ] While a group is FULL/paying/confirming, a new group for the same deal is refused (DEAL_IN_PROGRESS); after payment completes it is allowed.
- [ ] Disabling the offer at the store closes its open groups within `OPEN_GROUP_REVALIDATE_MINUTES`; members notified in their language.
- [ ] Payment deadline with partial payment → authorizations voided, no merchant orders.

## Pre-Launch Groups (non-partner stores)
- [ ] Unsupported store link on /start → "Start a Pre-Launch Group"; preview fills title/image/price from the page (or allows manual entry); details show as not verified.
- [ ] The warning (EN/AR) appears on create, group page, join and My groups; badge PRE-LAUNCH GROUP; no payment, checkout or order controls anywhere.
- [ ] www / tracking / variant links of one product resolve to the same group; a partner store's link is redirected to the regular flow.
- [ ] Joining with several units, overfill refused, target reached → COMPLETED (not an order).
- [ ] `POST /api/groups/<pre-launch id>/payments` → 409 PRE_LAUNCH_NOT_PURCHASABLE.
- [ ] Admin → Store demand: figures match the groups; CSV export; outreach message copies in EN/AR; no customer names/emails.
- [ ] Store set to ACTIVE_PARTNER only with an eligible linked store on the same domain; revalidation blocks on price change/out of stock and notifies; members accept → sent to the partner group.
