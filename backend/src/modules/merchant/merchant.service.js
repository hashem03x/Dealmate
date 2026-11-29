import crypto from 'node:crypto';
import { config } from '../../config/env.js';
import { randomToken, sha256 } from '../../utils/crypto.js';
import { badRequest, conflict, notFound } from '../../utils/errors.js';
import { assertPublicHttpUrl } from '../../utils/safeFetch.js';
import { normalizeHostname } from '../../utils/url.js';
import { GroupMember } from '../groups/groupMember.model.js';
import { GroupPost, TERMINAL_STATUSES } from '../groups/groupPost.model.js';
import { BADGE_BLOCK_HANDLE, normalizeShop, themeEditorUrl } from '../integrations/shopify/oauth.js';
import { Store } from '../stores/store.model.js';
import { StoreIntegration } from '../stores/storeIntegration.model.js';
import { onboardingChecklist } from './onboarding.service.js';
import { ShopifyInstallClaim } from './shopifyClaim.model.js';

export const MAX_STORES_PER_MERCHANT = 5;
const GROUPS_PAGE_SIZE = 20;

/** Store the merchant owns, or 404 (never reveals whether another merchant's store exists). */
export async function loadOwnedStore(user, storeId) {
  const store = await Store.findOne({ _id: storeId, owner: user._id });
  if (!store) throw notFound('Store');
  return store;
}

const loadIntegration = (store) => StoreIntegration.findOne({ store: store._id }).select('+connectionCodeExpiresAt');

/**
 * Validates the declared store website against the platform. The URL is a declaration only: it never
 * claims a domain (domains are filled from a verified connection).
 */
export function checkWebsite(websiteUrl, platform) {
  const url = assertPublicHttpUrl(websiteUrl);
  const host = normalizeHostname(url.hostname);
  if (platform === 'woocommerce' && host.endsWith('.myshopify.com')) {
    throw badRequest('PLATFORM_MISMATCH', 'This is a Shopify store address. Choose Shopify as the platform.', { fields: { websiteUrl: 'This is a Shopify store address. Choose Shopify as the platform.' } });
  }
  return { url: `${url.origin}`, host };
}

export async function createMerchantStore(user, { storeName, platform, websiteUrl, country }) {
  const owned = await Store.countDocuments({ owner: user._id });
  if (owned >= MAX_STORES_PER_MERCHANT) throw conflict('STORE_LIMIT', `A merchant account can manage up to ${MAX_STORES_PER_MERCHANT} stores.`);
  const site = checkWebsite(websiteUrl, platform);
  // A verified domain already managed by a merchant can't be registered again. An unowned store
  // (installed from the Shopify App Store, or registered by DealMate operations) can be claimed, but
  // only through the verified connection (Shopify OAuth / plugin check), never by this declaration.
  if (await Store.exists({ domains: site.host, owner: { $exists: true } })) {
    throw conflict('STORE_ALREADY_REGISTERED', 'This store is already registered on DealMate. If it’s yours, contact DealMate support.');
  }
  const slugBase = storeName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'store';
  const store = await Store.create({
    name: storeName,
    slug: `${slugBase}-${crypto.randomBytes(3).toString('hex')}`,
    platform,
    domains: [],
    websiteUrl: site.url,
    country,
    owner: user._id,
    verificationStatus: 'PENDING_REVIEW',
    groupBuyingEnabled: false,
  });
  await StoreIntegration.create({ store: store._id, platform });
  return store;
}

/** Owner-facing view: profile, connection state (no credentials) and the derived onboarding checklist. */
export async function merchantStoreView(store) {
  const integration = await loadIntegration(store);
  const caps = {};
  for (const [k, v] of integration?.capabilities ?? []) caps[k] = { supported: Boolean(v?.supported), verifiedAt: v?.verifiedAt ?? null, detail: v?.detail ?? null };
  return {
    id: String(store._id),
    name: store.name,
    slug: store.slug,
    logoUrl: store.logoUrl ?? null,
    description: store.description ?? '',
    websiteUrl: store.websiteUrl ?? null,
    country: store.country ?? null,
    publicContact: { email: store.publicContact?.email ?? null, phone: store.publicContact?.phone ?? null },
    platform: store.platform,
    domains: store.domains,
    currency: store.currency ?? null,
    verificationStatus: store.verificationStatus,
    status: store.status,
    groupBuyingEnabled: store.groupBuyingEnabled,
    publicUrl: `${config.PUBLIC_APP_URL}/stores/${store.slug}`,
    createdAt: store.createdAt,
    integration: integration
      ? {
          connectionStatus: integration.connectionStatus,
          shopDomain: integration.externalShopId ?? null,
          connectedAt: integration.connectedAt ?? null,
          scopes: integration.scopes ?? [],
          pluginVersion: integration.pluginVersion ?? null,
          connectionCodeExpiresAt: integration.connectionCodeExpiresAt ?? null,
          health: { status: integration.health?.status ?? 'UNKNOWN', checkedAt: integration.health?.checkedAt ?? null, lastError: integration.health?.lastError ?? null },
          capabilities: caps,
          lastWebhookAt: integration.lastWebhookAt ?? null,
        }
      : null,
    onboarding: onboardingChecklist(store, integration),
    // Shopify theme editor links that open with a DealMate app block ready to add (nothing changes until saved).
    themeEditor:
      store.platform === 'shopify' && integration?.connectionStatus === 'CONNECTED' && integration.externalShopId && config.SHOPIFY_API_KEY
        ? {
            groupBuyButton: themeEditorUrl(integration.externalShopId),
            badge: themeEditorUrl(integration.externalShopId, { template: 'index', handle: BADGE_BLOCK_HANDLE, target: 'newAppsSection' }),
          }
        : null,
  };
}

export async function updateMerchantStore(store, patch) {
  const integration = await StoreIntegration.findOne({ store: store._id });
  if (patch.platform && patch.platform !== store.platform) {
    // Switching platform is only possible before a connection exists.
    if (integration && integration.connectionStatus !== 'PENDING') throw conflict('ALREADY_CONNECTED', 'Disconnect the store before switching platform.');
    store.platform = patch.platform;
    if (integration) {
      integration.platform = patch.platform;
      await integration.save();
    }
  }
  if (patch.websiteUrl !== undefined) {
    const site = checkWebsite(patch.websiteUrl, store.platform);
    // Once a domain is verified, the website must stay on it.
    if (store.domains.length && !store.domains.includes(site.host)) {
      throw badRequest('WEBSITE_DOMAIN_LOCKED', 'Your store’s website must stay on its connected domain.', { fields: { websiteUrl: `Use an address on ${store.domains[0]}.` } });
    }
    store.websiteUrl = site.url;
  }
  if (patch.name !== undefined) store.name = patch.name;
  if (patch.description !== undefined) store.description = patch.description;
  if (patch.logoUrl !== undefined) store.logoUrl = patch.logoUrl || undefined;
  if (patch.country !== undefined) store.country = patch.country;
  if (patch.publicContact !== undefined) store.publicContact = { email: patch.publicContact.email || undefined, phone: patch.publicContact.phone || undefined };
  await store.save();
  return store;
}

/** One-time install link: the Shopify install it starts is linked to this store after OAuth succeeds. */
export async function createShopifyInstallLink(user, store, shopParam) {
  if (store.platform !== 'shopify') throw conflict('WRONG_PLATFORM', 'This store is set up for WooCommerce.');
  const shop = normalizeShop(shopParam);
  const token = randomToken(24);
  await ShopifyInstallClaim.create({ tokenHash: sha256(token), user: user._id, store: store._id, shop, expiresAt: new Date(Date.now() + 10 * 60_000) });
  const url = new URL(`${config.PUBLIC_API_URL}/api/integrations/shopify/install`);
  url.searchParams.set('shop', shop);
  url.searchParams.set('claim', token);
  return { url: url.toString(), shop };
}

// ---- Dashboard ----

export const groupReference = (id) => `DM-${String(id).slice(-6).toUpperCase()}`;
const progress = (g) => (g.requiredQuantity > 0 ? Math.min(100, Math.round((g.confirmedQuantity / g.requiredQuantity) * 100)) : 0);

/** Real counts from this store's GroupPost records. "Active" = any non-terminal lifecycle state. */
export async function dashboardStats(store) {
  const byStatus = await GroupPost.aggregate([{ $match: { store: store._id } }, { $group: { _id: '$status', n: { $sum: 1 } } }]);
  const count = (pred) => byStatus.filter((r) => pred(r._id)).reduce((s, r) => s + r.n, 0);
  const activeIds = await GroupPost.find({ store: store._id, status: { $nin: TERMINAL_STATUSES } }).distinct('_id');
  const participants = activeIds.length ? (await GroupMember.distinct('user', { group: { $in: activeIds }, status: 'ACTIVE' })).length : 0;
  return {
    activeGroups: count((s) => !TERMINAL_STATUSES.includes(s)),
    openGroups: count((s) => s === 'OPEN'),
    fullGroups: count((s) => s === 'FULL'),
    completedGroups: count((s) => s === 'COMPLETED'),
    activeParticipants: participants,
  };
}

const LIST_FILTERS = {
  active: { status: { $nin: TERMINAL_STATUSES } },
  open: { status: 'OPEN' },
  full: { status: 'FULL' },
  completed: { status: 'COMPLETED' },
  all: {},
};

const groupRow = (g) => ({
  id: String(g._id),
  reference: groupReference(g._id),
  productTitle: g.product.title,
  offerTitle: g.offer?.title ?? null,
  imageUrl: g.product.images?.[0] ?? null,
  status: g.status,
  createdAt: g.createdAt,
  expiresAt: g.expiresAt,
  requiredQuantity: g.requiredQuantity,
  reservedQuantity: g.reservedQuantity ?? 0,
  confirmedQuantity: g.confirmedQuantity,
  memberCount: g.memberCount,
  progress: progress(g),
});

export async function listStoreGroups(store, { status = 'active', page = 1 }) {
  const filter = { store: store._id, ...LIST_FILTERS[status] };
  const [total, groups] = await Promise.all([
    GroupPost.countDocuments(filter),
    GroupPost.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * GROUPS_PAGE_SIZE)
      .limit(GROUPS_PAGE_SIZE),
  ]);
  return { total, page, pageSize: GROUPS_PAGE_SIZE, groups: groups.map(groupRow) };
}

/** Group detail for the store: what's claimed per item and option, never who claimed it. */
export async function storeGroupDetail(store, groupId) {
  const g = await GroupPost.findOne({ _id: groupId, store: store._id });
  if (!g) throw notFound('Group');
  const members = await GroupMember.find({ group: g._id, status: 'ACTIVE' }).select('lines');
  const claimed = new Map();
  for (const m of members) for (const l of m.lines) claimed.set(`${l.componentKey}|${l.variantId}`, (claimed.get(`${l.componentKey}|${l.variantId}`) ?? 0) + l.quantity);
  const variantTitle = new Map((g.product.variants ?? []).map((v) => [v.id, v.title]));
  return {
    ...groupRow(g),
    currency: g.offer.currency,
    bundlePrice: g.offer.bundlePrice,
    // Per item: the group's own quantity counters, plus confirmed units per option (for stock planning).
    components: (g.components ?? []).map((c) => ({
      key: c.key,
      title: c.title ?? null,
      requiredQuantity: c.requiredQuantity,
      openQuantity: c.openQuantity,
      reservedQuantity: c.reservedQuantity ?? 0,
      confirmedQuantity: c.confirmedQuantity ?? 0,
      byVariant: [...claimed.entries()]
        .filter(([k]) => k.startsWith(`${c.key}|`))
        .map(([k, quantity]) => ({ variantTitle: variantTitle.get(k.split('|')[1]) ?? null, quantity })),
    })),
  };
}
