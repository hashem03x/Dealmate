import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config/env.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { authLimiter, writeLimiter } from '../../middleware/rateLimit.js';
import { idParams, validate } from '../../middleware/validate.js';
import { asyncHandler, conflict } from '../../utils/errors.js';
import { audit } from '../audit/audit.js';
import { password, sendSession } from '../auth/auth.routes.js';
import * as auth from '../auth/auth.service.js';
import { refreshIntegrationHealth } from '../integrations/health.service.js';
import { issueWooConnectionCode } from '../integrations/integrations.routes.js';
import { Store } from '../stores/store.model.js';
import { StoreIntegration } from '../stores/storeIntegration.model.js';
import { User } from '../users/user.model.js';
import * as merchant from './merchant.service.js';

/**
 * Merchant portal. Merchants manage their store's connection and onboarding and monitor its groups;
 * they can't create, join or change groups, and never see customers' personal details.
 * Every store route loads the store by { _id, owner: me } — another merchant's store is a 404.
 */
const router = Router();

const phone = z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a valid phone number.');
const country = z.string().trim().regex(/^[A-Za-z]{2}$/, 'Choose a country.').transform((c) => c.toUpperCase());
const storeFields = {
  storeName: z.string().trim().min(2, 'Enter your store’s name.').max(120),
  platform: z.enum(['shopify', 'woocommerce'], { message: 'Choose Shopify or WooCommerce.' }),
  websiteUrl: z.string().trim().max(300).regex(/^https:\/\/\S+$/i, 'Enter your store’s web address, starting with https://'),
  country,
};

// ---- Signup (public) ----
router.post(
  '/register',
  authLimiter,
  validate({
    body: z.object({
      displayName: z.string().trim().min(2, 'Enter your name.').max(60),
      email: z.email('Enter a valid email address.').max(254),
      phone,
      password,
      locale: z.enum(['en', 'ar']).optional(),
      acceptTerms: z.literal(true, { message: 'Accept the Terms and Privacy Policy to continue.' }),
      ...storeFields,
    }),
  }),
  asyncHandler(async (req, res) => {
    const { storeName, platform, websiteUrl, country: cc, acceptTerms: _accepted, ...account } = req.body;
    // Validate the store before creating the account, so a rejected store leaves no account behind.
    merchant.checkWebsite(websiteUrl, platform);
    const user = await auth.register(account, { role: 'merchant' });
    let store;
    try {
      store = await merchant.createMerchantStore(user, { storeName, platform, websiteUrl, country: cc });
    } catch (err) {
      await User.deleteOne({ _id: user._id });
      throw err;
    }
    await audit({ actorType: 'user', actor: user._id, action: 'merchant.registered', entityType: 'Store', entityId: store._id, metadata: { platform } });
    sendSession(res, user, await auth.issueSession(user, { userAgent: req.get('user-agent') }), 201);
  }),
);

// Everything below: signed-in merchant accounts only (customers and DealMate admins are refused).
router.use(requireAuth, requireRole('merchant'));
const storeParams = z.object({ storeId: idParams.shape.id });
const owned = (req) => merchant.loadOwnedStore(req.user, req.params.storeId);

router.get(
  '/stores',
  asyncHandler(async (req, res) => {
    const stores = await Store.find({ owner: req.user._id }).sort({ createdAt: 1 });
    res.set('Cache-Control', 'no-store');
    res.json({ stores: await Promise.all(stores.map(merchant.merchantStoreView)) });
  }),
);

router.post(
  '/stores',
  writeLimiter,
  validate({ body: z.object(storeFields) }),
  asyncHandler(async (req, res) => {
    const store = await merchant.createMerchantStore(req.user, req.body);
    await audit({ actorType: 'user', actor: req.user._id, action: 'merchant.store_added', entityType: 'Store', entityId: store._id, metadata: { platform: store.platform } });
    res.status(201).json({ store: await merchant.merchantStoreView(store) });
  }),
);

router.get(
  '/stores/:storeId',
  validate({ params: storeParams }),
  asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ store: await merchant.merchantStoreView(await owned(req)) });
  }),
);

// Profile only. Verification, suspension, group buying, domains and integration data are not editable here.
router.patch(
  '/stores/:storeId',
  writeLimiter,
  validate({
    params: storeParams,
    body: z
      .object({
        name: z.string().trim().min(2).max(120),
        description: z.string().trim().max(600),
        logoUrl: z.union([z.literal(''), z.string().trim().url().startsWith('https://', 'Use an https:// image address.').max(500)]),
        websiteUrl: z.string().trim().url().max(300),
        country,
        platform: z.enum(['shopify', 'woocommerce']),
        publicContact: z.object({ email: z.union([z.literal(''), z.email('Enter a valid email address.').max(254)]), phone: z.union([z.literal(''), phone]) }),
      })
      .partial()
      .strict(),
  }),
  asyncHandler(async (req, res) => {
    const store = await merchant.updateMerchantStore(await owned(req), req.body);
    await audit({ actorType: 'user', actor: req.user._id, action: 'merchant.store_updated', entityType: 'Store', entityId: store._id, metadata: { fields: Object.keys(req.body) } });
    res.json({ store: await merchant.merchantStoreView(store) });
  }),
);

// ---- Connecting ----
router.post(
  '/stores/:storeId/shopify/install',
  writeLimiter,
  validate({ params: storeParams, body: z.object({ shop: z.string().trim().max(100) }) }),
  asyncHandler(async (req, res) => {
    const store = await owned(req);
    res.json(await merchant.createShopifyInstallLink(req.user, store, req.body.shop));
  }),
);

router.post(
  '/stores/:storeId/woocommerce/connection-code',
  writeLimiter,
  validate({ params: storeParams }),
  asyncHandler(async (req, res) => {
    const store = await owned(req);
    if (store.platform !== 'woocommerce') throw conflict('WRONG_PLATFORM', 'This store is set up for Shopify.');
    const integration = (await StoreIntegration.findOne({ store: store._id })) ?? (await StoreIntegration.create({ store: store._id, platform: 'woocommerce' }));
    // A new code resets the connection to "pending", so it's never issued over a live connection.
    if (integration.connectionStatus === 'CONNECTED') throw conflict('ALREADY_CONNECTED', 'Your store is already connected. Disconnect it in the plugin first to reconnect.');
    const code = await issueWooConnectionCode(integration);
    await audit({ actorType: 'user', actor: req.user._id, action: 'merchant.connection_code_issued', entityType: 'Store', entityId: store._id });
    res.set('Cache-Control', 'no-store');
    res.json({ code, apiUrl: config.PUBLIC_API_URL, expiresAt: new Date(Date.now() + 24 * 3600_000) });
  }),
);

const HEALTH_COOLDOWN_MS = 30_000;
router.post(
  '/stores/:storeId/health-check',
  writeLimiter,
  validate({ params: storeParams }),
  asyncHandler(async (req, res) => {
    const store = await owned(req);
    const integration = await StoreIntegration.findOne({ store: store._id });
    if (integration?.connectionStatus !== 'CONNECTED') throw conflict('NOT_CONNECTED', 'Connect your store first.');
    const last = integration.health?.checkedAt ? new Date(integration.health.checkedAt).getTime() : 0;
    if (Date.now() - last < HEALTH_COOLDOWN_MS) throw conflict('CHECK_TOO_SOON', 'A check just ran. Try again in a few seconds.');
    await refreshIntegrationHealth(store._id);
    res.json({ store: await merchant.merchantStoreView(await Store.findById(store._id)) });
  }),
);

// ---- Monitoring (read-only) ----
router.get(
  '/stores/:storeId/dashboard',
  validate({ params: storeParams }),
  asyncHandler(async (req, res) => {
    const store = await owned(req);
    res.set('Cache-Control', 'no-store');
    res.json({ stats: await merchant.dashboardStats(store) });
  }),
);

router.get(
  '/stores/:storeId/groups',
  validate({
    params: storeParams,
    query: z.object({ status: z.enum(['active', 'open', 'full', 'completed', 'all']).default('active'), page: z.coerce.number().int().min(1).max(10_000).default(1) }),
  }),
  asyncHandler(async (req, res) => {
    const store = await owned(req);
    res.set('Cache-Control', 'no-store');
    res.json(await merchant.listStoreGroups(store, req.validQuery));
  }),
);

router.get(
  '/stores/:storeId/groups/:groupId',
  validate({ params: z.object({ storeId: idParams.shape.id, groupId: idParams.shape.id }) }),
  asyncHandler(async (req, res) => {
    const store = await owned(req);
    res.set('Cache-Control', 'no-store');
    res.json({ group: await merchant.storeGroupDetail(store, req.params.groupId) });
  }),
);

export default router;
