import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { config } from '../../../config/env.js';
import { logger } from '../../../config/logger.js';
import { hmacHex, randomToken, sha256, timingSafeEqualStr } from '../../../utils/crypto.js';
import { AppError, badRequest, conflict } from '../../../utils/errors.js';
import { normalizeHostname } from '../../../utils/url.js';
import { audit } from '../../audit/audit.js';
import { ShopifyInstallClaim } from '../../merchant/shopifyClaim.model.js';
import { Store } from '../../stores/store.model.js';
import { StoreIntegration } from '../../stores/storeIntegration.model.js';
import { refreshIntegrationHealth } from '../health.service.js';
import { OFFER_METAOBJECT_TYPE } from './adapter.js';
import { exchangeToken, SHOP_DOMAIN_RE, shopifyGraphql } from './client.js';

const stateSchema = new mongoose.Schema({
  state: { type: String, required: true, unique: true },
  shop: { type: String, required: true },
  // Set when the install was started from the merchant portal (see merchant/shopifyClaim.model.js).
  claim: { type: mongoose.Schema.Types.ObjectId },
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
});
const OAuthState = mongoose.models.ShopifyOAuthState || mongoose.model('ShopifyOAuthState', stateSchema);

const callbackUrl = () => `${config.PUBLIC_API_URL}/api/integrations/shopify/callback`;
const webhookUrl = () => `${config.PUBLIC_API_URL}/api/webhooks/shopify`;

export function assertShopifyConfigured() {
  if (!config.shopifyConfigured) {
    throw new AppError(503, 'SHOPIFY_NOT_CONFIGURED', 'The DealMate Shopify app is not configured on this server.');
  }
}

export function normalizeShop(shop) {
  const s = String(shop ?? '').trim().toLowerCase();
  if (!SHOP_DOMAIN_RE.test(s)) throw badRequest('INVALID_SHOP', 'Enter a valid *.myshopify.com domain.');
  return s;
}

/** Handle of the app block in the theme app extension (shopify-app/extensions/dealmate-group-buy/blocks). */
export const THEME_BLOCK_HANDLE = 'group-buy-button';

/**
 * Theme-editor deep link that opens the merchant's live theme on the product template with the
 * DealMate app block ready to add to the main product section. Nothing is added until the merchant saves.
 */
export function themeEditorUrl(shopParam, { template = 'product', handle = THEME_BLOCK_HANDLE, target = 'mainSection' } = {}) {
  const shop = normalizeShop(shopParam);
  const url = new URL(`https://${shop}/admin/themes/current/editor`);
  url.searchParams.set('template', template);
  url.searchParams.set('addAppBlockId', `${config.SHOPIFY_API_KEY}/${handle}`);
  url.searchParams.set('target', target);
  return url.toString();
}

/** Handle of the "Available on DealMate" badge app block. */
export const BADGE_BLOCK_HANDLE = 'dealmate-badge';

/**
 * Step 1: redirect the merchant to Shopify's authorization screen.
 * `claimToken`: one-time token from the merchant portal linking this install to a merchant's store.
 */
export async function buildInstallUrl(shopParam, { claimToken } = {}) {
  assertShopifyConfigured();
  const shop = normalizeShop(shopParam);
  let claim = null;
  if (claimToken) {
    claim = await ShopifyInstallClaim.findOne({ tokenHash: sha256(String(claimToken)), shop, usedAt: null, expiresAt: { $gt: new Date() } });
    if (!claim) throw badRequest('INVALID_CLAIM', 'This connection link expired. Start again from your DealMate merchant dashboard.');
  }
  const state = randomToken(24);
  await OAuthState.create({ state, shop, claim: claim?._id, expiresAt: new Date(Date.now() + 10 * 60_000) });
  const url = new URL(`https://${shop}/admin/oauth/authorize`);
  url.searchParams.set('client_id', config.SHOPIFY_API_KEY);
  url.searchParams.set('scope', config.SHOPIFY_SCOPES);
  url.searchParams.set('redirect_uri', callbackUrl());
  url.searchParams.set('state', state);
  return { url: url.toString(), state };
}

/** Shopify signs OAuth redirects: hex HMAC-SHA256 over the sorted query string without `hmac`. */
export function verifyOAuthQuery(query) {
  const { hmac, signature, ...rest } = query;
  if (typeof hmac !== 'string') return false;
  const message = Object.keys(rest)
    .sort()
    .map((k) => `${k}=${Array.isArray(rest[k]) ? rest[k].join(',') : rest[k]}`)
    .join('&');
  return timingSafeEqualStr(hmacHex(config.SHOPIFY_API_SECRET, message), hmac);
}

async function ensureOfferDefinition(integration) {
  const data = await shopifyGraphql(
    integration,
    `mutation($definition: MetaobjectDefinitionCreateInput!) {
      metaobjectDefinitionCreate(definition: $definition) { metaobjectDefinition { id } userErrors { code message } } }`,
    {
      definition: {
        type: OFFER_METAOBJECT_TYPE,
        name: 'DealMate group offer',
        description: 'Bundle offers customers can buy together through DealMate.',
        access: { admin: 'MERCHANT_READ_WRITE', storefront: 'NONE' },
        displayNameKey: 'title',
        fieldDefinitions: [
          { key: 'title', name: 'Offer title', type: 'single_line_text_field', required: true },
          { key: 'description', name: 'Description', type: 'multi_line_text_field' },
          { key: 'product', name: 'Product', type: 'product_reference', required: true },
          { key: 'bundle_price', name: 'Bundle price', type: 'number_decimal', required: true },
          { key: 'components', name: 'Bundle items (JSON)', type: 'json', required: true },
          { key: 'max_units_per_member', name: 'Max items per member', type: 'number_integer' },
          { key: 'member_fees', name: 'Per-member fees (JSON)', type: 'json' },
          { key: 'conditions', name: 'Conditions (JSON list)', type: 'json' },
          { key: 'taxes_included', name: 'Prices include taxes', type: 'boolean', required: true },
          { key: 'discount_id', name: 'Linked discount ID', type: 'single_line_text_field' },
          { key: 'starts_at', name: 'Starts at', type: 'date_time' },
          { key: 'ends_at', name: 'Ends at', type: 'date_time' },
          { key: 'active', name: 'Active', type: 'boolean', required: true },
        ],
      },
    },
  );
  const errs = data.metaobjectDefinitionCreate.userErrors.filter((e) => e.code !== 'TAKEN');
  if (errs.length) throw new Error(`Offer definition: ${errs.map((e) => e.message).join('; ')}`);
}

const WEBHOOK_TOPICS = ['ORDERS_UPDATED', 'ORDERS_CANCELLED', 'FULFILLMENTS_CREATE', 'FULFILLMENTS_UPDATE', 'REFUNDS_CREATE', 'APP_UNINSTALLED'];

async function ensureWebhooks(integration) {
  const existing = await shopifyGraphql(integration, `{ webhookSubscriptions(first: 50) { nodes { topic uri } } }`);
  const have = new Set(existing.webhookSubscriptions.nodes.filter((n) => n.uri === webhookUrl()).map((n) => n.topic));
  // Each topic is attempted on its own: Shopify refuses order/fulfillment topics until the app has
  // protected customer data access, and that must not also block APP_UNINSTALLED.
  const failures = [];
  for (const topic of WEBHOOK_TOPICS.filter((t) => !have.has(t))) {
    try {
      const res = await shopifyGraphql(
        integration,
        `mutation($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) {
          webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { userErrors { message } } }`,
        { topic, sub: { uri: webhookUrl(), format: 'JSON' } },
      );
      const errs = res.webhookSubscriptionCreate.userErrors;
      if (errs.length) failures.push(`${topic}: ${errs.map((e) => e.message).join('; ')}`);
    } catch (err) {
      failures.push(`${topic}: ${err.message}`);
    }
  }
  if (failures.length) throw new Error(`Webhook subscriptions failed — ${failures.join(' | ')}`);
}

/**
 * Step 2: OAuth callback. Verifies HMAC + state, exchanges the code for an expiring offline token,
 * then registers (or refreshes) the store. A newly installed store starts in PENDING_REVIEW with group
 * buying off — DealMate operations must verify it and readiness must pass before it can host groups.
 */
export async function handleCallback(query, { cookieState } = {}) {
  assertShopifyConfigured();
  if (!verifyOAuthQuery(query)) throw badRequest('INVALID_SIGNATURE', 'Invalid Shopify signature.');
  const shop = normalizeShop(query.shop);
  // The state must also match the cookie set on the browser that started the install (install CSRF).
  if (!cookieState || !timingSafeEqualStr(cookieState, String(query.state ?? ''))) {
    throw badRequest('INVALID_STATE', 'This installation link expired. Start the installation again.');
  }
  const stateDoc = await OAuthState.findOneAndDelete({ state: String(query.state ?? ''), shop, expiresAt: { $gt: new Date() } });
  if (!stateDoc) throw badRequest('INVALID_STATE', 'This installation link expired. Start the installation again.');
  if (typeof query.code !== 'string') throw badRequest('INVALID_CODE', 'Missing authorization code.');

  // A portal install is linked to the merchant only now, after Shopify authenticated the shop owner.
  let claim = null;
  if (stateDoc.claim) {
    claim = await ShopifyInstallClaim.findOneAndUpdate({ _id: stateDoc.claim, shop, usedAt: null }, { $set: { usedAt: new Date() } }, { new: true });
    if (!claim) throw badRequest('INVALID_CLAIM', 'This connection link was already used. Start again from your DealMate merchant dashboard.');
  }

  const creds = await exchangeToken(shop, { code: query.code, expiring: 1 });

  let integration = await StoreIntegration.findOne({ platform: 'shopify', externalShopId: shop }).select('+credentialsEnc');
  const probe = new StoreIntegration({ platform: 'shopify', externalShopId: shop, store: new mongoose.Types.ObjectId() });
  probe.setCredentials(creds);
  const meta = await shopifyGraphql(probe, `{ shop { name myshopifyDomain currencyCode primaryDomain { host } } }`);
  const domains = [...new Set([meta.shop.primaryDomain?.host, shop].filter(Boolean).map(normalizeHostname))];

  let store;
  if (integration) {
    store = await Store.findById(integration.store);
    if (claim) {
      // Already installed (e.g. from the Shopify App Store): attach it to the merchant, unless another
      // merchant manages it.
      if (store.owner && !store.owner.equals(claim.user)) {
        throw conflict('STORE_ALREADY_OWNED', 'This Shopify store is already managed by another DealMate merchant account. Contact DealMate support if this is your store.');
      }
      store.owner = claim.user;
      if (!store._id.equals(claim.store)) await discardPlaceholderStore(claim.store, claim.user);
    }
    store.domains = [...new Set([...store.domains, ...domains])];
    store.currency = meta.shop.currencyCode;
    await saveStoreDomains(store);
  } else if (claim) {
    // First connection of the merchant's own store: its domains now come from Shopify (verified).
    store = await Store.findOne({ _id: claim.store, owner: claim.user });
    if (!store) throw badRequest('INVALID_CLAIM', 'This DealMate store no longer exists. Start again from your merchant dashboard.');
    store.platform = 'shopify';
    store.domains = domains;
    store.currency = meta.shop.currencyCode;
    await saveStoreDomains(store);
    integration = (await StoreIntegration.findOne({ store: store._id }).select('+credentialsEnc')) ?? new StoreIntegration({ store: store._id, platform: 'shopify' });
    integration.platform = 'shopify';
    integration.externalShopId = shop;
  } else {
    const slugBase = meta.shop.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'store';
    store = await Store.create({
      name: meta.shop.name,
      slug: `${slugBase}-${crypto.randomBytes(2).toString('hex')}`,
      platform: 'shopify',
      domains,
      currency: meta.shop.currencyCode,
      verificationStatus: 'PENDING_REVIEW',
      groupBuyingEnabled: false,
    });
    integration = new StoreIntegration({ store: store._id, platform: 'shopify', externalShopId: shop });
  }
  integration.setCredentials(creds);
  integration.scopes = String(creds.scope).split(',').filter(Boolean);
  integration.apiVersion = config.SHOPIFY_API_VERSION;
  integration.connectionStatus = 'CONNECTED';
  integration.connectedAt = new Date();
  integration.apiBaseUrl = `https://${shop}/admin/api/${config.SHOPIFY_API_VERSION}`;
  await integration.save();
  await audit({ actorType: 'integration', action: 'integration.connected', entityType: 'Store', entityId: store._id, metadata: { platform: 'shopify' } });

  try {
    await ensureOfferDefinition(integration);
    await ensureWebhooks(integration);
  } catch (err) {
    logger.error({ err, shop }, 'Shopify post-install setup incomplete');
  }
  await refreshIntegrationHealth(store._id);
  return { store, merchantPortal: Boolean(claim) };
}

/** Saves a store whose domains changed; a domain held by another DealMate store is a conflict. */
async function saveStoreDomains(store) {
  try {
    await store.save();
  } catch (err) {
    if (err?.code === 11000) throw conflict('DOMAIN_TAKEN', 'This store’s domain is already registered with another DealMate store. Contact DealMate support.');
    throw err;
  }
}

/** Removes a merchant's never-connected placeholder store when their shop turned out to exist already. */
async function discardPlaceholderStore(storeId, userId) {
  const integ = await StoreIntegration.findOne({ store: storeId });
  if (integ?.connectionStatus === 'CONNECTED') return;
  const removed = await Store.findOneAndDelete({ _id: storeId, owner: userId });
  if (removed) await StoreIntegration.deleteOne({ store: storeId });
}
